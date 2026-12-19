const { startStack } = require("./support/stack");

module.exports = async function globalSetup() {
  const stack = await startStack();
  console.log(`[e2e] stack up (client ${stack.state.build}) API ${stack.state.apiUrl} SPA ${stack.state.spaUrl}`);
  // Returned function is the teardown: stops only the processes started above.
  return async () => {
    await stack.stop();
    console.log("[e2e] stack stopped");
  };
};
