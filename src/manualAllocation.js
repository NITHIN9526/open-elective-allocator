// Giving one student a course by hand. Administrators and HODs both use this,
// so capacity checks, undo history and the audit log work the same way for both.
const { rememberAllocation } = require("./allocationHistory");
const { audit } = require("./store");

const holdsSeat = row => ["PROPOSED", "APPROVED"].includes(row.status);

// Seats of a course already taken by students other than the one given.
const seatsTaken = (db, courseId, exceptPrn) =>
  db.allotments.filter(row => row.prn !== exceptPrn && row.courseId === courseId && holdsSeat(row)).length;

// An empty courseId marks the student as not allocated.
// Returns { message }, or { error } without changing anything.
function allocateManually(db, student, courseId, by, allocationStatus) {
  let allotment = db.allotments.find(row => row.prn === student.prn);
  const previousCourseId = allotment ? allotment.courseId : null;
  const course = courseId ? db.courses.find(item => item.id === courseId) : null;
  if (courseId && !course) return { error: "Select a valid course." };
  if (course && seatsTaken(db, course.id, student.prn) >= course.capacity) {
    return { error: course.name + " has reached its capacity (" + course.capacity + ")." };
  }

  rememberAllocation(db, "Manual allocation for " + student.prn, by);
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

module.exports = { allocateManually, seatsTaken, holdsSeat };
