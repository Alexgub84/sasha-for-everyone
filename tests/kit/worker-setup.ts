/**
 * In each test process: end with the runner. A killed runner otherwise leaves
 * its workers alive, and with them what their guardian would clean up.
 */
process.on("disconnect", () => {
  // Not process.exit: the test runner replaces it, and it no longer has a parent.
  process.kill(process.pid, "SIGKILL");
});
