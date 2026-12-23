// A browser check going to a space (ADR 132): Home or a project's square in the rail of a wide window (#837), else
// the title's sheet below 1001 px (#839). `where`: 'home', 'project' for the first project, or 'new' for New project
// (with no project yet too, #853).
async function goSpace(page, where = 'project') {
  const rail = page.locator('#rail [data-rail-new]:visible');
  const title = page.locator('.side-head #brand[role=button]:visible, [data-space-pick]:visible');
  await rail.or(title).first().waitFor({ timeout: 20000 });
  if (await rail.count()) {
    if (where !== 'new') return page.locator(where === 'home' ? '#rail .brand' : '#rail .rail-sq').first().click();
    await page.locator('#rail [data-rail-new]').click(); // "+": New bot or New project (#853)
    return page.locator('.ct-menu [data-new-project]').click();
  }
  await title.first().click();
  const sheet = page.locator('#spaces-sheet');
  await (where === 'home' ? sheet.locator('[data-space="home"]') : where === 'new' ? sheet.locator('[data-space=""]') : sheet.locator('.sp-row:not([data-space="home"]):not([data-space=""])').first()).click();
}

// The project page is the board (overview-board, ADR 245); a server before it opened the board from the overview (ADR 236).
async function openProjectBoard(page) {
  const settingsBack = page.locator('[data-ps-back]');
  if (await settingsBack.isVisible()) await settingsBack.click();
  const overview = page.locator('[data-po-board]');
  const board = page.locator('.cf-home:not(.po-home) .cf-top');
  await overview.or(board).first().waitFor({ timeout: 20000 });
  if (await overview.isVisible()) await overview.click();
  await board.waitFor();
}

// An item of the project page's "..." menu (data-head-settings, data-head-tidy ...): the menu is opened, the item clicked.
async function headItem(page, attr) {
  await page.locator('[data-cf-head-more]').click();
  await page.locator(`[${attr}]`).click();
}
// A server from before `feature`: without `project-conversation` the setup is its own steps (About, Team, Start), with
// About and the step bar, which a project set up in its conversation leaves out.
async function withoutFeature(page, feature) {
  await page.route('**/api/version', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    await route.fulfill({ json: { ...data, features: data.features.filter((f) => f !== feature) } });
  });
}
// The project's Team page: a button beside the title from 1001 px, an item of the "..." menu below it (#2547).
async function openTeam(page) {
  await page.locator('[data-cf-head-more]').waitFor({ timeout: 20000 });
  if (page.viewportSize().width < 1001) await headItem(page, 'data-head-team'); else await page.locator('[data-po-team]').click();
  await page.locator('[data-pt-root]').waitFor();
}
const openProjectSettings = (page) => headItem(page, 'data-head-settings');

module.exports = { goSpace, openProjectBoard, headItem, openTeam, withoutFeature, openProjectSettings };
