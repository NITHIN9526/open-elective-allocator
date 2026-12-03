// Giving one student a course by hand. Administrators and HODs both use this,
// so capacity checks, undo history and the audit log work the same way for both.
const { rememberAllocation } = require("./allocationHistory");
const { audit } = require("./store");
const config = require("./config");

const holdsSeat = row => ["PROPOSED", "APPROVED"].includes(row.status);

// Seats of a course already taken by students other than the one given.
const seatsTaken = (db, courseId, exceptPrn) =>
  db.allotments.filter(row => row.prn !== exceptPrn && row.courseId === courseId && holdsSeat(row)).length;

// Students from other departments who chose the course as their FIRST preference.
const demandFor = (db, course) => {
  const department = new Map(db.students.map(s => [s.prn, s.department]));
  return new Set(db.preferences
    .filter(p => p.courseId === course.id && p.rank === 1 && department.has(p.prn) && department.get(p.prn) !== course.offeredBy)
    .map(p => p.prn)).size;
};
const highDemand = (db, course) => demandFor(db, course) > course.capacity;
// Seats of a course held by one department's students (other than exceptPrn).
const departmentSeats = (db, courseId, department, exceptPrn) => {
  const students = new Map(db.students.map(s => [s.prn, s.department]));
  return db.allotments.filter(row => row.prn !== exceptPrn && row.courseId === courseId && holdsSeat(row) && students.get(row.prn) === department).length;
};
// Tie-breaker: a course wanted by more students than it has seats is shared between departments.
const quotaReached = (db, course, student) =>
  highDemand(db, course) && departmentSeats(db, course.id, student.department, student.prn) >= config.departmentQuota;

// An empty courseId marks the student as not allocated.
// Returns { message }, or { error } without changing anything.
function allocateManually(db, student, courseId, by, allocationStatus, { remember = true, enforceQuota = false } = {}) {
  let allotment = db.allotments.find(row => row.prn === student.prn);
  const previousCourseId = allotment ? allotment.courseId : null;
  const course = courseId ? db.courses.find(item => item.id === courseId) : null;
  if (courseId && !course) return { error: "Select a valid course." };
  if (course && seatsTaken(db, course.id, student.prn) >= course.capacity) {
    return { error: course.name + " has reached its capacity (" + course.capacity + ")." };
  }

  if (enforceQuota && course && quotaReached(db, course, student)) {
    return { quota: true, error: "Your department has used its " + config.departmentQuota + " seats in " + course.name + ", which has more demand than seats." };
  }
  if (remember) rememberAllocation(db, "Manual allocation for " + student.prn, by);
  if (!allotment) {
    allotment = { prn: student.prn, tieFlag: false };
    db.allotments.push(allotment);
  }
  Object.assign(allotment, {
    courseId: courseId || null, cgpa: Number(student.cgpa) || 0, preferenceRank: null,
    status: courseId ? "APPROVED" : "UNALLOCATED", reviewedBy: by, reviewedAt: new Date().toISOString()
  });

  const oldName = db.courses.find(item => item.id === previousCourseId)?.name || "Not allocated";
  const newName = course ? course.name : "Not allocated";
  audit(db, by, "MANUAL_COURSE_ALLOCATION", student.prn + ": " + oldName + " -> " + newName);
  db.meta.allocationStatus = allocationStatus;
  return {
    message: course ? student.prn + " allocated to " + newName + "."
      : student.prn + " is now marked as not allocated."
  };
}

// Gives each of the students their first preference (the saved preference with the lowest number
// that is still a valid course from another department). Students with higher CGPA are served first
// when seats run short. All changes make ONE undo step.
// Returns { allocated, unchanged, noPreference, full: [{prn, course}] }.
function allocateFirstPreferences(db, students, by, allocationStatus) {
  const summary = { allocated: 0, unchanged: 0, noPreference: 0, full: [], limited: [] };
  const plan = [];
  for (const student of students) {
    const choice = db.preferences
      .filter(p => p.prn === student.prn && p.rank <= config.maxPreferences)
      .sort((a, b) => a.rank - b.rank)
      .find(p => { const c = db.courses.find(item => item.id === p.courseId); return c && c.offeredBy !== student.department; });
    if (!choice) { summary.noPreference++; continue; }
    const row = db.allotments.find(item => item.prn === student.prn);
    if (row && row.courseId === choice.courseId && row.status === "APPROVED") { summary.unchanged++; continue; }
    plan.push({ student, courseId: choice.courseId });
  }
  if (!plan.length) return summary;
  plan.sort((a, b) => (Number(b.student.cgpa) || 0) - (Number(a.student.cgpa) || 0) || a.student.prn.localeCompare(b.student.prn));
  rememberAllocation(db, "First preference for " + plan.length + " student" + (plan.length === 1 ? "" : "s"), by);
  for (const { student, courseId } of plan) {
    const result = allocateManually(db, student, courseId, by, allocationStatus, { remember: false, enforceQuota: true });
    if (result.quota) summary.limited.push(student.prn);
    else if (result.error) summary.full.push({ prn: student.prn, course: db.courses.find(c => c.id === courseId).name });
    else summary.allocated++;
  }
  if (!summary.allocated) db.allocationHistory.pop(); // nothing changed, so nothing to undo
  return summary;
}

// Gives every one of the students the same course (an empty courseId means "not allocated").
// Higher CGPA first when seats run short. All changes make ONE undo step.
// Returns { allocated, unchanged, full: [prn] } or { error }.
function allocateToCourse(db, students, courseId, by, allocationStatus) {
  const course = courseId ? db.courses.find(item => item.id === courseId) : null;
  if (courseId && !course) return { error: "Select a valid course." };
  const summary = { allocated: 0, unchanged: 0, full: [], limited: [], course };
  const plan = [];
  for (const student of students) {
    if (course && course.offeredBy === student.department) return { error: "Students can't be given a course from their own department." };
    const row = db.allotments.find(item => item.prn === student.prn);
    const same = row && (row.courseId || "") === courseId && (!courseId || row.status === "APPROVED");
    if (same) summary.unchanged++; else plan.push(student);
  }
  if (!plan.length) return summary;
  plan.sort((a, b) => (Number(b.cgpa) || 0) - (Number(a.cgpa) || 0) || a.prn.localeCompare(b.prn));
  rememberAllocation(db, (course ? course.name + " for " : "Not allocated for ") + plan.length + " student" + (plan.length === 1 ? "" : "s"), by);
  for (const student of plan) {
    const result = allocateManually(db, student, courseId, by, allocationStatus, { remember: false, enforceQuota: true });
    if (result.quota) summary.limited.push(student.prn);
    else if (result.error) summary.full.push(student.prn); else summary.allocated++;
  }
  if (!summary.allocated) db.allocationHistory.pop();
  return summary;
}

// Each student gets their own course: plan = [{ student, courseId }] (an empty courseId means "not allocated").
// Higher CGPA first when seats run short. All changes make ONE undo step.
// Returns { allocated, unchanged, full: [prn], limited: [prn] }.
function allocateByChoices(db, plan, by, allocationStatus) {
  const summary = { allocated: 0, unchanged: 0, full: [], limited: [] };
  const todo = [];
  for (const item of plan) {
    const row = db.allotments.find(r => r.prn === item.student.prn);
    const same = row && (row.courseId || "") === item.courseId && (!item.courseId || row.status === "APPROVED");
    if (same) summary.unchanged++; else todo.push(item);
  }
  if (!todo.length) return summary;
  // Removals first so the seats they free can be used by others in the same save.
  todo.sort((a, b) => (a.courseId ? 1 : 0) - (b.courseId ? 1 : 0) || (Number(b.student.cgpa) || 0) - (Number(a.student.cgpa) || 0) || a.student.prn.localeCompare(b.student.prn));
  rememberAllocation(db, "Course choices saved for " + todo.length + " student" + (todo.length === 1 ? "" : "s"), by);
  for (const { student, courseId } of todo) {
    const result = allocateManually(db, student, courseId, by, allocationStatus, { remember: false, enforceQuota: true });
    if (result.quota) summary.limited.push(student.prn);
    else if (result.error) summary.full.push(student.prn); else summary.allocated++;
  }
  if (!summary.allocated) db.allocationHistory.pop();
  return summary;
}

module.exports = { allocateByChoices, allocateManually, allocateFirstPreferences, allocateToCourse, seatsTaken, holdsSeat, highDemand, departmentSeats };
