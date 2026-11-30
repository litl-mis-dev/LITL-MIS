// Confirm labels that remove, reject or end something. Their confirmation
// dialogs get a red Confirm button (ConfirmationDialog) so they never look
// like a plain Save.
const DANGER_LABEL = /^(delete|remove|reject|revoke|deactivate|clear|archive|move to temporary)\b/i;

export const confirmTone = (label) => (DANGER_LABEL.test(String(label ?? "").trim()) ? "danger" : "default");
