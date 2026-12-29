const { defineConfig } = require("cypress");
const { eyeshinePlugin } = require("eyeshine/cypress/plugin");

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      eyeshinePlugin(on, config);
      return config;
    },
  },
});
