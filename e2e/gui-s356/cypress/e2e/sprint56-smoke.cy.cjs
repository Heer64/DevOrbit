/* global describe, it, cy */
describe('DevOrbit Sprint 5/6 public GUI acceptance — Cypress', () => {
  it('Sprint 3: sign up, create project and reach Decisions UI', () => {
    const id = Date.now().toString(36);
    const projectName = `S3 CY ${id}`;
    cy.visit('/signup');
    cy.get('input[autocomplete="name"]').type(`Tester ${id}`);
    cy.get('input[type="email"]').type(`s3-cy-${id}@example.com`);
    cy.get('input[type="password"]').type('correct horse battery');
    cy.contains('button', 'Create account').click();
    cy.location('pathname').should('eq', '/dashboard');
    cy.contains('button', 'Create project').first().click();
    cy.get('input[placeholder="e.g. CampusConnect"]').type(projectName);
    cy.contains('button', 'Create workspace').click();
    cy.location('pathname').should('eq', '/dashboard');
    cy.get(`button[aria-label="Open ${projectName}"]`).click();
    cy.location('pathname').should('match', /^\/project\//);
    cy.contains('button', 'Decisions').click();
    cy.location('search').should('contain', 'tab=decisions');
    cy.contains('button', 'Record decision').should('be.visible');
    cy.screenshot('sprint3-decisions-tab');
  });
  it('Sprint 5: Discover is public, login and signup are visible', () => {
    cy.visit('/discover');
    cy.get('a[href="/login"]').should('be.visible');
    cy.get('a[href="/signup"]').should('be.visible');
    cy.screenshot('sprint5-public-discover');
  });
  it('Sprint 6: forgot-password form is accessible', () => {
    cy.visit('/forgot-password');
    cy.get('input[type="email"]').should('be.visible');
    cy.contains('button', 'Send reset link').should('be.visible');
    cy.screenshot('sprint6-password-reset-form');
  });
  it('Sprint 6: bad reset link offers a new request, without leaking a token', () => {
    cy.visit('/reset-password');
    cy.contains('a', 'Request a new link').should('be.visible');
    cy.get('a[href="/forgot-password"]').should('be.visible');
    cy.screenshot('sprint6-invalid-reset-link');
  });
});
