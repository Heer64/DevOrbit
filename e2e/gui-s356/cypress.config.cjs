/* global require, module */
const { defineConfig } = require('cypress');
module.exports = defineConfig({
  video: true,
  screenshotsFolder: 'evidence/cypress/screenshots',
  videosFolder: 'evidence/cypress/videos',
  e2e: {
    baseUrl: process.env.GUI_BASE_URL || 'http://localhost:5173',
    specPattern: 'cypress/e2e/**/*.cy.cjs',
    supportFile: false,
    setupNodeEvents() {},
  },
});
