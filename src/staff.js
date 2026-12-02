// HOD and tutor accounts: managed by administrators and limited to their own department.
// Everything is view-only, except that an HOD may be allowed to allocate courses.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const XLSX = require("xlsx");
const config = require("./config");
const { requireAdmin } = require("./middleware");
const { readDb, writeDb, audit } = require("./store");
const { safeCell } = require("./studentImportExport");
const { allocateManually, allocateFirstPreferences, allocateToCourse, seatsTaken, holdsSeat, highDemand, departmentSeats } = require("./manualAllocation");

const ROLES = { HOD: "HOD", TUTOR: "Tutor" };
const PERMISSIONS = [
  { key: "details", label: "Student details", hint: "CGPA (tutors also see mobile and email)" },
  { key: "preferences", label: "Course preferences", hint: "Each student's chosen courses in order" },
  { key: "allotments", label: "Allotment results", hint: "The course allotted to each student" },
  { key: "download", label: "Excel/CSV download", hint: "Download the data allowed above" },
  { key: "demand", label: "Course selection counts", hint: "How many students chose each course this department offers, and who they are", hodOnly: true },
  { key: "allocate", label: "Allocate courses", hint: "See and change the allocated course of this department's students", hodOnly: true }
];

// HOD-only permissions are checked against the role every time, not just when saved.
const hodCan = (member, key) => member.role === "HOD" && Boolean(member.permissions && member.permissions[key]);

// For each course the department offers: how many students (from other departments) chose it.
function courseDemand(db, member) {
  const students = new Map(db.students.map(student => [student.prn, student]));
  const everyone = new Set();
  const courses = db.courses
    .filter(course => course.offeredBy === member.department)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(course => {
      const bestRank = new Map();
      const chosenBy = new Map();
      db.preferences.forEach(p => {
        const student = students.get(p.prn);
        if (p.courseId !== course.id || p.rank > config.maxPreferences || !student || student.department === course.offeredBy) return;
        bestRank.set(p.prn, Math.min(p.rank, bestRank.get(p.prn) ?? p.rank));
        chosenBy.set(p.prn, { prn: student.prn, name: student.name, department: student.department, rank: bestRank.get(p.prn) });
        everyone.add(p.prn);
      });
      const byChoice = Array.from({ length: config.maxPreferences }, (_, i) =>
        [...bestRank.values()].filter(rank => rank === i + 1).length);
      const allocated = db.allotments.filter(row => row.courseId === course.id && holdsSeat(row)).length;
      // Grouped department by department (A-Z), then by preference, then PRN.
      const deptName = code => (db.departments.find(d => d.code === code) || {}).name || code;
      const choosers = [...chosenBy.values()].sort((a, b) =>
        deptName(a.department).localeCompare(deptName(b.department)) || a.rank - b.rank || a.prn.localeCompare(b.prn));
      const byDepartment = new Map();
      choosers.forEach(c => byDepartment.set(c.department, (byDepartment.get(c.department) || 0) + 1));
      return {
        id: course.id, name: course.name, capacity: course.capacity, students: bestRank.size,
        byChoice, allocated, available: Math.max(0, course.capacity - allocated),
        choosers, byDepartment: [...byDepartment.entries()].map(([code, count]) => ({ code, count }))
          .sort((a, b) => deptName(a.code).localeCompare(deptName(b.code)))
      };
    });
  return { courses, totalStudents: everyone.size };
}

// How many of the department's students have saved their course preferences (same rule as the admin chart).
function savedSummary(db, member) {
  const savedPrns = new Set(db.preferences.map(p => p.prn));
  const students = db.students.filter(student => student.department === member.department);
  const saved = students.filter(student => savedPrns.has(student.prn)).length;
  const total = students.length;
  return { total, saved, notSaved: total - saved, percent: total ? Math.round((saved / total) * 100) : 0 };
}

// The allocation page: the department's active students and the courses they may take.
// CGPA and preferences are included only if those permissions are also given.
function allocationPage(db, member) {
  const allowed = member.permissions || {};
  const courses = db.courses
    .filter(course => course.offeredBy !== member.department)
    .map(course => ({
      id: course.id, name: course.name, capacity: course.capacity, used: seatsTaken(db, course.id),
      // High demand: more students chose it than it has seats, so each department gets a limited share.
      highDemand: highDemand(db, course), departmentUsed: departmentSeats(db, course.id, member.department), quota: config.departmentQuota
    }));
  const students = db.students
    .filter(student => student.department === member.department && student.accountStatus === "ACTIVE")
    .sort((a, b) => a.prn.localeCompare(b.prn))
    .map(student => {
      const allotment = db.allotments.find(row => row.prn === student.prn);
      const course = allotment && db.courses.find(item => item.id === allotment.courseId);
      const options = courses.map(item => ({ id: item.id, name: item.name, capacity: item.capacity, used: seatsTaken(db, item.id, student.prn) }));
      // A course of their own department (set by an administrator) is shown so saving doesn't remove it by accident.
      if (course && course.offeredBy === member.department) {
        options.push({ id: course.id, name: course.name, capacity: course.capacity, used: seatsTaken(db, course.id, student.prn) });
      }
      // The course they would get from "Their 1st preference": the best-ranked saved choice that is open to them.
      const firstChoice = db.preferences.filter(p => p.prn === student.prn && p.rank <= config.maxPreferences)
        .sort((a, b) => a.rank - b.rank).find(p => courses.some(item => item.id === p.courseId));
      return {
        prn: student.prn, name: student.name, first: firstChoice ? firstChoice.courseId : "",
        cgpa: allowed.details ? student.cgpa : null,
        choices: !allowed.preferences ? [] : db.preferences.filter(p => p.prn === student.prn && p.rank <= config.maxPreferences)
          .sort((a, b) => a.rank - b.rank)
          .map(p => ({ rank: p.rank, id: p.courseId, name: (db.courses.find(item => item.id === p.courseId) || {}).name || p.courseId })),
        current: course ? { id: course.id, name: course.name, status: allotment.status } : null,
        options
      };
    });
  return { courses, students, showCgpa: Boolean(allowed.details), showChoices: Boolean(allowed.preferences) };
}

// Builds the only student data a staff member may see. The dashboard and the
// downloads both use this, so a permission applies to both in the same way.
function staffTable(db, member) {
  const allowed = member.permissions || {};
  if (!allowed.details && !allowed.preferences && !allowed.allotments) return { columns: [], rows: [] };
  const courseName = id => (db.courses.find(course => course.id === id) || {}).name || id || "";
  const columns = ["PRN", "Name"];
  const showContact = member.role !== "HOD"; // HODs don't see students' phone numbers or emails
  if (allowed.details) columns.push("CGPA", ...(showContact ? ["Mobile", "Email"] : []));
  if (allowed.preferences) for (let i = 1; i <= config.maxPreferences; i++) columns.push("Preference " + i);
  if (allowed.allotments) columns.push("Allotted course");
  const rows = db.students
    .filter(student => student.department === member.department)
    .sort((a, b) => a.prn.localeCompare(b.prn))
    .map(student => {
      const row = [student.prn, student.name];
      if (allowed.details) {
        row.push(student.cgpa ?? "", ...(showContact ? [student.mobile || "", student.email || ""] : []));
      }
      if (allowed.preferences) {
        // One cell per preference: course name, with the course code under it.
        for (let rank = 1; rank <= config.maxPreferences; rank++) {
          const choice = db.preferences.find(p => p.prn === student.prn && p.rank === rank);
          row.push(choice ? [courseName(choice.courseId), choice.courseId] : "");
        }
      }
      if (allowed.allotments) {
        const allotment = db.allotments.find(a => a.prn === student.prn);
        row.push(allotment ? courseName(allotment.courseId) : "");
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
  PERMISSIONS.forEach(item => {
    values.permissions[item.key] = ticked.includes(item.key) && (!item.hodOnly || values.role === "HOD");
  });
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
    res.locals.staffAccess = { demand: hodCan(member, "demand"), allocate: hodCan(member, "allocate") };
    next();
  }

  const requireHodPermission = key => (req, res, next) => {
    if (!hodCan(req.staffMember, key)) {
      return res.status(403).render("error", { title: "Access denied", message: "Your account does not have permission for this page." });
    }
    next();
  };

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
    // The saved / not saved summary is only counts: always for an HOD, for a tutor only with the preferences permission.
    const saved = member.role === "HOD" || member.permissions.preferences ? savedSummary(db, member) : null;
    // HODs who may allocate also get the course capacity and the allocation controls on this page.
    const allocation = hodCan(member, "allocate") ? allocationPage(db, member) : null;
    res.render("staff-dashboard", {
      title: "Department students", member, roleName: ROLES[member.role], semester: config.semester, saved,
      allocation, ...staffTable(db, member)
    });
  });

  app.get("/staff/courses", requireStaff, requireHodPermission("demand"), (req, res) => {
    const member = req.staffMember;
    res.render("staff-courses", { title: "Course selections", member, ...courseDemand(readDb(req), member) });
  });

  // Allocation now lives on the Students page.
  app.get("/staff/allocation", requireStaff, requireHodPermission("allocate"), (req, res) => res.redirect("/staff"));

  // Selected students get their first preference as their course.
  const giveFirstPreferences = (req, res) => {
    const db = readDb(req);
    const member = req.staffMember;
    const done = (type, message) => { flash(req, type, message); res.redirect("/staff"); };
    const raw = req.body.prns;
    const prns = new Set((Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter(v => typeof v === "string"));
    if (!prns.size) return done("error", "Tick at least one student first.");
    const students = db.students.filter(s => prns.has(s.prn) && s.department === member.department && s.accountStatus === "ACTIVE");
    if (!students.length) return done("error", "None of the selected students are in your department.");
    const r = allocateFirstPreferences(db, students, member.username + " (HOD)", "MANUAL_HOD_UPDATED");
    if (r.allocated) writeDb(db);
    const notes = [];
    if (r.unchanged) notes.push(r.unchanged + " already had it");
    if (r.noPreference) notes.push(r.noPreference + " had no valid preference saved");
    if (r.full.length) notes.push(r.full.length + " not given because the course is full (" + r.full.map(x => x.prn).join(", ") + ")");
    if (r.limited.length) notes.push(r.limited.length + " not given because your department has used its " + config.departmentQuota + " seats in a high-demand course (" + r.limited.join(", ") + ")");
    const base = r.allocated ? r.allocated + " student" + (r.allocated === 1 ? "" : "s") + " allocated their first preference." : "No student was allocated.";
    done(r.allocated ? "success" : "error", base + (notes.length ? " " + notes.join("; ") + "." : ""));
  };
  app.post("/staff/allocation-first-preference", requireStaff, requireHodPermission("allocate"), giveFirstPreferences);

  // Selected students all get the chosen course.
  app.post("/staff/allocation-course", requireStaff, requireHodPermission("allocate"), (req, res) => {
    // "Their 1st preference" in the dropdown: each student gets their own first choice, still only on Save.
    if (req.body.courseId === "__first") return giveFirstPreferences(req, res);
    const db = readDb(req);
    const member = req.staffMember;
    const done = (type, message) => { flash(req, type, message); res.redirect("/staff"); };
    const raw = req.body.prns;
    const prns = new Set((Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter(v => typeof v === "string"));
    if (!prns.size) return done("error", "Tick at least one student first.");
    if (typeof req.body.courseId !== "string") return done("error", "Select a course.");
    const courseId = req.body.courseId.trim() === "__none" ? "" : req.body.courseId.trim();
    if (req.body.courseId.trim() === "") return done("error", "Select a course first.");
    const students = db.students.filter(s => prns.has(s.prn) && s.department === member.department && s.accountStatus === "ACTIVE");
    if (!students.length) return done("error", "None of the selected students are in your department.");
    const r = allocateToCourse(db, students, courseId, member.username + " (HOD)", "MANUAL_HOD_UPDATED");
    if (r.error) return done("error", r.error);
    if (r.allocated) writeDb(db);
    const what = r.course ? "allocated to " + r.course.name : "marked as not allocated";
    const notes = [];
    if (r.unchanged) notes.push(r.unchanged + " already had it");
    if (r.full.length) notes.push(r.full.length + " not given because the course is full (" + r.full.join(", ") + ")");
    if (r.limited.length) notes.push(r.limited.length + " not given because your department has used its " + config.departmentQuota + " seats in this high-demand course (" + r.limited.join(", ") + ")");
    done(r.allocated ? "success" : "error",
      (r.allocated ? r.allocated + " student" + (r.allocated === 1 ? "" : "s") + " " + what + "." : "No student was changed.") + (notes.length ? " " + notes.join("; ") + "." : ""));
  });

  // Each student gets the course of the preference column picked for them (radio buttons on the Students page).
  app.post("/staff/allocation-by-preference", requireStaff, requireHodPermission("allocate"), (req, res) => {
    const db = readDb(req);
    const member = req.staffMember;
    const done = (type, message) => { flash(req, type, message); res.redirect("/staff"); };
    const students = db.students.filter(s => s.department === member.department && s.accountStatus === "ACTIVE");
    const groups = new Map(); // courseId -> students
    let skipped = 0;
    for (const student of students) {
      const rank = Number(req.body["pick_" + student.prn]);
      if (!Number.isInteger(rank) || rank < 1 || rank > config.maxPreferences) continue;
      const choice = db.preferences.find(p => p.prn === student.prn && p.rank === rank);
      const course = choice && db.courses.find(c => c.id === choice.courseId);
      if (!course || course.offeredBy === student.department) { skipped++; continue; }
      if (!groups.has(course.id)) groups.set(course.id, []);
      groups.get(course.id).push(student);
    }
    if (!groups.size) return done("error", skipped ? "The chosen preference is not available for those students." : "Choose a preference for at least one student first.");
    let allocated = 0, unchanged = 0;
    const notes = [];
    for (const [courseId, list] of groups) {
      const r = allocateToCourse(db, list, courseId, member.username + " (HOD)", "MANUAL_HOD_UPDATED");
      if (r.error) return done("error", r.error);
      allocated += r.allocated; unchanged += r.unchanged;
      if (r.full.length) notes.push(r.full.length + " not given because " + r.course.name + " is full (" + r.full.join(", ") + ")");
      if (r.limited.length) notes.push(r.limited.length + " not given because your department has used its " + config.departmentQuota + " seats in " + r.course.name + " (" + r.limited.join(", ") + ")");
    }
    if (allocated) writeDb(db);
    if (unchanged) notes.unshift(unchanged + " already had it");
    if (skipped) notes.push(skipped + " had no valid course for that preference");
    done(allocated ? "success" : "error",
      (allocated ? allocated + " student" + (allocated === 1 ? "" : "s") + " allocated by preference." : "No student was changed.") + (notes.length ? " " + notes.join("; ") + "." : ""));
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
    const flat = row => row.map(value => Array.isArray(value) ? value.join("\n") : value);
    if (format === "csv") {
      const quote = value => '"' + safeCell(value).replace(/"/g, '""') + '"';
      res.type("text/csv; charset=utf-8");
      return res.send("﻿" + [columns, ...rows.map(flat)].map(row => row.map(quote).join(",")).join("\r\n"));
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([columns, ...rows.map(flat)]), "Students");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.send(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
  });
};
