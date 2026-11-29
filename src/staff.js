// HOD and tutor accounts: managed by administrators, view-only access to their own department.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const XLSX = require("xlsx");
const config = require("./config");
const { requireAdmin } = require("./middleware");
const { readDb, writeDb, audit } = require("./store");
const { safeCell } = require("./studentImportExport");

const ROLES = { HOD: "HOD", TUTOR: "Tutor" };
const PERMISSIONS = [
  { key: "details", label: "Student details", hint: "CGPA, mobile, email and profile status" },
  { key: "preferences", label: "Course preferences", hint: "Each student's chosen courses in order" },
  { key: "allotments", label: "Allotment results", hint: "Allotted course and its status" },
  { key: "download", label: "Excel/CSV download", hint: "Download the data allowed above" }
];

// Builds the only student data a staff member may see. The dashboard and the
// downloads both use this, so a permission applies to both in the same way.
function staffTable(db, member) {
  const allowed = member.permissions || {};
  if (!allowed.details && !allowed.preferences && !allowed.allotments) return { columns: [], rows: [] };
  const courseName = id => (db.courses.find(course => course.id === id) || {}).name || id || "";
  const columns = ["PRN", "Name"];
  if (allowed.details) columns.push("CGPA", "Mobile", "Email", "Profile status");
  if (allowed.preferences) columns.push("Course preferences");
  if (allowed.allotments) columns.push("Allotted course", "Allotment status");
  const rows = db.students
    .filter(student => student.department === member.department)
    .sort((a, b) => a.prn.localeCompare(b.prn))
    .map(student => {
      const row = [student.prn, student.name];
      if (allowed.details) {
        row.push(student.cgpa ?? "", student.mobile || "", student.email || "",
          student.profileCompleted ? "Completed" : "Incomplete");
      }
      if (allowed.preferences) {
        row.push(db.preferences.filter(p => p.prn === student.prn).sort((a, b) => a.rank - b.rank)
          .map(p => p.rank + ". " + courseName(p.courseId)).join("; "));
      }
      if (allowed.allotments) {
        const allotment = db.allotments.find(a => a.prn === student.prn);
        row.push(allotment ? courseName(allotment.courseId) : "", allotment ? allotment.status : "NOT_ALLOCATED");
      }
      return row;
    });
  return { columns, rows };
}

function readForm(db, body, current) {
  const values = {
    name: String(body.name || "").trim(),
    username: String(body.username || "").trim().toLowerCase(),
    role: String(body.role || "").trim().toUpperCase(),
    department: String(body.department || "").trim().toUpperCase(),
    permissions: {}
  };
  const ticked = [].concat(body.permissions || []);
  PERMISSIONS.forEach(item => { values.permissions[item.key] = ticked.includes(item.key); });
  let error = null;
  if (!values.name || values.name.length > 150) error = "Enter a valid name.";
  else if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(values.username)) error = "Username must be 3–40 letters, numbers, dots, hyphens or underscores.";
  else if ((db.staff || []).some(s => s !== current && s.username === values.username)) error = "That username is already in use.";
  else if (!Object.prototype.hasOwnProperty.call(ROLES, values.role)) error = "Select HOD or Tutor.";
  else if (!db.departments.some(d => d.code === values.department)) error = "Select a valid department.";
  return { values, error };
}

const validPassword = password => password.length >= 8 && password.length <= 72;

module.exports = function registerStaffRoutes(app, { loginLimiter, flash }) {
  // Re-read the account on every request, so changes made by the admin apply immediately.
  function requireStaff(req, res, next) {
    const user = req.session.user;
    if (!user || user.role !== "STAFF") {
      return res.status(403).render("error", { title: "Access denied", message: "HOD or tutor access is required." });
    }
    const member = (readDb(req).staff || []).find(s => s.id === user.staffId);
    if (!member || !member.active || member.sessionVersion !== user.sessionVersion) {
      return req.session.destroy(() => res.redirect("/staff/login"));
    }
    req.staffMember = member;
    next();
  }

  // ---- Administrator: manage HOD and tutor accounts ----
  app.get("/admin/staff", requireAdmin, (req, res) => {
    const db = readDb(req);
    res.render("admin-staff", {
      title: "HODs & Tutors", staff: db.staff || [], departments: db.departments,
      roles: ROLES, permissionList: PERMISSIONS
    });
  });

  app.post("/admin/staff", requireAdmin, loginLimiter, async (req, res, next) => {
    try {
      const db = readDb(req);
      const { values, error } = readForm(db, req.body);
      const password = String(req.body.password || "");
      const problem = error || (validPassword(password) ? null : "The password must be between 8 and 72 characters.");
      if (problem) { flash(req, "error", problem); return res.redirect("/admin/staff"); }
      db.staff ||= [];
      db.staff.push({
        id: crypto.randomUUID(), ...values, passwordHash: await bcrypt.hash(password, 12),
        active: true, sessionVersion: 1, createdAt: new Date().toISOString()
      });
      audit(db, req.session.user.username, "STAFF_CREATED", values.username + " (" + values.role + ", " + values.department + ")");
      writeDb(db);
      flash(req, "success", ROLES[values.role] + " account created for " + values.name + ".");
      res.redirect("/admin/staff");
    } catch (err) { next(err); }
  });

  // Looks up the account named in the URL, or sends the admin back to the list.
  function findMember(req, res) {
    const db = readDb(req);
    const member = (db.staff || []).find(s => s.id === req.params.id);
    if (!member) { flash(req, "error", "Account not found."); res.redirect("/admin/staff"); }
    return { db, member };
  }

  app.get("/admin/staff/:id/edit", requireAdmin, (req, res) => {
    const { db, member } = findMember(req, res);
    if (!member) return;
    res.render("admin-staff-edit", {
      title: "Edit HOD / Tutor", member, departments: db.departments,
      roles: ROLES, permissionList: PERMISSIONS
    });
  });

  app.post("/admin/staff/:id/edit", requireAdmin, (req, res) => {
    const { db, member } = findMember(req, res);
    if (!member) return;
    const { values, error } = readForm(db, req.body, member);
    if (error) { flash(req, "error", error); return res.redirect("/admin/staff/" + member.id + "/edit"); }
    Object.assign(member, values, { active: req.body.active === "yes" });
    const granted = PERMISSIONS.filter(p => member.permissions[p.key]).map(p => p.key).join(", ") || "none";
    audit(db, req.session.user.username, "STAFF_UPDATED",
      member.username + " (" + member.role + ", " + member.department + (member.active ? "" : ", disabled") + "); access: " + granted);
    writeDb(db);
    flash(req, "success", "Account updated.");
    res.redirect("/admin/staff");
  });

  app.post("/admin/staff/:id/password", requireAdmin, loginLimiter, async (req, res, next) => {
    try {
      const { db, member } = findMember(req, res);
      if (!member) return;
      const password = String(req.body.newPassword || "");
      const editPage = "/admin/staff/" + member.id + "/edit";
      if (!validPassword(password)) { flash(req, "error", "The password must be between 8 and 72 characters."); return res.redirect(editPage); }
      if (password !== String(req.body.confirmPassword || "")) { flash(req, "error", "The password and confirmation do not match."); return res.redirect(editPage); }
      member.passwordHash = await bcrypt.hash(password, 12);
      member.sessionVersion += 1; // signs out any session using the old password
      audit(db, req.session.user.username, "STAFF_PASSWORD_CHANGED", member.username);
      writeDb(db);
      flash(req, "success", "Password changed for " + member.username + ".");
      res.redirect(editPage);
    } catch (err) { next(err); }
  });

  app.post("/admin/staff/:id/delete", requireAdmin, (req, res) => {
    const { db, member } = findMember(req, res);
    if (!member) return;
    db.staff = db.staff.filter(s => s.id !== member.id);
    audit(db, req.session.user.username, "STAFF_DELETED", member.username);
    writeDb(db);
    flash(req, "success", "Account removed.");
    res.redirect("/admin/staff");
  });

  // ---- HOD / tutor portal ----
  app.get("/staff/login", (req, res) => res.render("staff-login", { title: "HOD / Tutor login", error: null }));

  app.post("/staff/login", loginLimiter, async (req, res, next) => {
    try {
      const username = String(req.body.username || "").trim().toLowerCase();
      const password = String(req.body.password || "");
      const db = readDb(req);
      const member = (db.staff || []).find(s => s.username === username && s.active);
      if (!member || !password || !(await bcrypt.compare(password, member.passwordHash))) {
        audit(db, username, "LOGIN_FAILED", "Invalid staff credentials");
        writeDb(db);
        return res.status(401).render("staff-login", { title: "HOD / Tutor login", error: "Invalid username or password." });
      }
      audit(db, member.username, "LOGIN_SUCCESS", "Signed in through staff login");
      writeDb(db);
      req.session.regenerate(error => {
        if (error) return next(error);
        req.session.user = { role: "STAFF", staffId: member.id, sessionVersion: member.sessionVersion, name: member.name };
        req.session.save(saveError => (saveError ? next(saveError) : res.redirect("/staff")));
      });
    } catch (err) { next(err); }
  });

  app.get("/staff", requireStaff, (req, res) => {
    const db = readDb(req);
    const member = req.staffMember;
    res.render("staff-dashboard", {
      title: "Department students", member, roleName: ROLES[member.role], semester: config.semester,
      ...staffTable(db, member)
    });
  });

  // POST (not GET) so that recording the download in the audit log is saved safely.
  app.post("/staff/export", requireStaff, (req, res) => {
    const db = readDb(req);
    const member = req.staffMember;
    const { columns, rows } = staffTable(db, member);
    if (!member.permissions.download || !columns.length) {
      return res.status(403).render("error", { title: "Access denied", message: "You do not have permission to download this data." });
    }
    const format = req.body.format === "csv" ? "csv" : "xlsx";
    const fileName = "students-" + member.department + "-" + new Date().toISOString().slice(0, 10) + "." + format;
    audit(db, member.username, "STAFF_EXPORT", member.department + " (" + format + ")");
    writeDb(db);
    res.setHeader("Content-Disposition", 'attachment; filename="' + fileName + '"');
    if (format === "csv") {
      const quote = value => '"' + safeCell(value).replace(/"/g, '""') + '"';
      res.type("text/csv; charset=utf-8");
      return res.send("﻿" + [columns, ...rows].map(row => row.map(quote).join(",")).join("\r\n"));
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([columns, ...rows]), "Students");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
  });
};
