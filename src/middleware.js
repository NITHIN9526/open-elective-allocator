const crypto = require("crypto");

function requireAuth(req, res, next) {
  if (!req.session.user) {
    req.session.flash = { type: "error", message: "Please sign in to continue." };
    return res.redirect("/login");
  }
  next();
}
function requireStudent(req, res, next) {
  if (!req.session.user || req.session.user.role !== "STUDENT") return res.status(403).render("error", { title: "Access denied", message: "Student access is required." });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.user || !["ADMIN", "SUPER_ADMIN"].includes(req.session.user.role)) return res.status(403).render("error", { title: "Access denied", message: "Administrator access is required." });
  next();
}
function csrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    res.locals.csrfToken = req.session.csrfToken;
  // The roster upload is multipart/form-data, which the global body parser cannot read.
  // That one route validates the token itself (verifyCsrf in src/studentImportExport.js, after multer).
  const isRosterUpload = req.method === "POST" && req.originalUrl.split("?")[0] === "/admin/student-data/preview";
  if (req.method === "POST" && !isRosterUpload) {
    const token = req.body && req.body._csrf;
    const expected = req.session.csrfToken;
    if (typeof token !== "string" || !expected || token.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      // Sign-in forms: send the person to a fresh form instead of a dead end.
      const loginPath = req.originalUrl.split("?")[0];
      if (loginPath === "/student/login" || loginPath === "/admin/login" || loginPath === "/staff/login") {
        req.session.flash = { type: "error", message: "Your page had expired. Please sign in again." };
        return res.redirect(303, loginPath === "/staff/login" ? "/admin/login" : loginPath);
      }
      return res.status(403).render("error", { title: "Request rejected", message: "The form security token was invalid. Reload the page (do not use the Back button) and try again." });
    }
  }
  next();
}
module.exports = { requireAuth, requireStudent, requireAdmin, csrf };
