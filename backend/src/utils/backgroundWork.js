// Hostinger stops the app after five minutes without requests, and on every
// deploy. Work that runs after its request has been answered (payment
// reminders) would be cut off halfway, so shutdown waits for it, but never
// longer than `maxMs`, which stays under the 10-second forced exit.
const waitForBackgroundWork = (work, maxMs) => {
  let timer
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), maxMs) })
  return Promise.race([Promise.resolve(work).then(() => 'finished', () => 'finished'), timeout])
    .finally(() => clearTimeout(timer))
}

module.exports = { waitForBackgroundWork }
