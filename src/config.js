module.exports = {
  collegeName: "Government Polytechnic College, Palakkad",
  semester: 6,
  maxPreferences: 3,
  defaultStudentPassword: "12345",
  defaultCourseCapacity: 65,
  // When more students put a course as their first preference than it has seats, each department may take at most this many seats in it.
  departmentQuota: 12,
  sessionMaxAgeMs: 30 * 24 * 60 * 60 * 1000 // no short auto-logout; users stay signed in until they sign out
};
