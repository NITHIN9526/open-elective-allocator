// prn -> [course name for preference 1, 2, 3...] ("" when that preference is not saved).
// Used for the "Preference" dropdown that filters and sorts student tables.
const config = require("./config");

function prefCourses(db) {
  const names = new Map(db.courses.map(c => [c.id, c.name]));
  const map = {};
  for (const p of db.preferences) {
    if (!names.has(p.courseId) || !(p.rank >= 1 && p.rank <= config.maxPreferences)) continue;
    (map[p.prn] ||= Array(config.maxPreferences).fill(""))[p.rank - 1] = names.get(p.courseId);
  }
  return map;
}

module.exports = { prefCourses };
