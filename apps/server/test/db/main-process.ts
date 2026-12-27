/**
 * The real server, which stops when it is told to by whoever started it. In Windows a process cannot be sent
 * the signal of Ctrl+C from another one: they can only kill it. Told anything else, it fails with that.
 */
process.stdin.once('data', (told) => {
  if (String(told) === 'stop') process.emit('SIGINT')
  else void Promise.reject(new Error(String(told)))
})
await import('../../src/main.ts')
