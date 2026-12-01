// #0 Vorlage
import { expect, test } from '@playwright/test'

test('Startseite zeigt die App', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#root')).not.toBeEmpty()
})
