// Longest text each kind of field takes, the same across every form. The
// server uses the same list (LIMITS in backend/src/utils/validators.js; a
// backend test keeps the two equal), and the database columns are sized to match.
//   General text (names, titles, places, labels, remarks): 255
//   Long text (descriptions, messages): 1000
//   Fields with a format keep their own limit (email, password, student number…)
export const LIMITS = {
    name: 255,
    suffix: 10,
    email: 254,
    password: 72,
    studentNumber: 20,
    eventTitle: 255,
    proponent: 255,
    eventLocation: 255,
    eventDescription: 1000,
    url: 255,
    announcementTitle: 255,
    announcementMessage: 1000,
    disbursementField: 255,
    fundCategory: 255,
    documentName: 255,
    remarks: 255,
    revokeReason: 255,
    membersListLastName: 255,
    contactName: 255,
    contactOrganization: 255,
    contactSubject: 255,
    contactMessage: 1000,
    notificationTitle: 255,
    search: 100,
    certificateId: 64, // the 8-character ID, its 36-character public ID, or its 64-character SHA-256 fingerprint
    schoolYear: 9,
    amount: 10,
    percentage: 3, // whole numbers 0–100
};
