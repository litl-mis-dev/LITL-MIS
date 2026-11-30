import { useEffect } from "react";

// Keyboard behaviour shared by every dialog (any element with
// role="dialog" or "alertdialog" and aria-modal="true"), so each one doesn't
// have to implement it:
// - when a dialog opens, focus moves into it (unless something inside is
//   already focused, e.g. an autoFocus field): the element marked
//   data-dialog-initial, else the first form field, else its close button;
// - Tab and Shift+Tab stay inside the top dialog;
// - Escape presses the dialog's own close button (data-dialog-close, a
//   "Close…"/"Dismiss" button, or the "Cancel"/"Close" button). A disabled
//   button (an action is running) means Escape does nothing;
// - when the dialog closes, focus returns to where it was.
// Mounted once at the app root.

const DIALOG = '[aria-modal="true"]:is([role="dialog"], [role="alertdialog"])';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([disabled]):not([readonly]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select:not([disabled]), textarea:not([disabled]):not([readonly])';

const isVisible = (el) => el.getClientRects().length > 0;

function topDialog() {
  const open = [...document.querySelectorAll(DIALOG)].filter(isVisible);
  return open[open.length - 1] ?? null;
}

function closeButton(dialog) {
  const marked = dialog.querySelector("[data-dialog-close]");
  if (marked) return marked;
  const buttons = [...dialog.querySelectorAll("button")];
  return buttons.find((b) => /^(close|dismiss)\b/i.test(b.getAttribute("aria-label") ?? ""))
    ?? buttons.find((b) => /^(cancel|close)$/i.test(b.textContent.trim()))
    ?? null;
}

function focusable(dialog) {
  return [...dialog.querySelectorAll(FOCUSABLE)].filter(isVisible);
}

function focusInto(dialog) {
  if (dialog.contains(document.activeElement)) return;
  const target = dialog.querySelector("[data-dialog-initial]:not([disabled])")
    ?? [...dialog.querySelectorAll(FIELD)].find(isVisible)
    ?? closeButton(dialog)
    ?? focusable(dialog)[0];
  if (target) {
    target.focus({ preventScroll: true });
  } else {
    if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
    dialog.focus({ preventScroll: true });
  }
}

export default function DialogKeyboard() {
  useEffect(() => {
    const returnFocus = new Map(); // open dialog -> element focused before it opened

    function sync() {
      for (const dialog of document.querySelectorAll(DIALOG)) {
        if (returnFocus.has(dialog) || !isVisible(dialog)) continue;
        returnFocus.set(dialog, document.activeElement);
        focusInto(dialog);
      }
      for (const [dialog, previous] of returnFocus) {
        if (document.contains(dialog) && isVisible(dialog)) continue;
        returnFocus.delete(dialog);
        const lost = !document.activeElement || document.activeElement === document.body || !document.contains(document.activeElement);
        if (lost && previous && document.contains(previous)) previous.focus({ preventScroll: true });
      }
    }

    function onKeyDown(event) {
      const dialog = topDialog();
      if (!dialog) return;
      if (event.key === "Escape" && !event.defaultPrevented) {
        const button = closeButton(dialog);
        if (button && !button.disabled) {
          event.preventDefault();
          button.click();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable(dialog);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = dialog.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    }

    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "role", "class", "style", "hidden"] });
    document.addEventListener("keydown", onKeyDown);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return null;
}
