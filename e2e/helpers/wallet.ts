import type { Page } from '@playwright/test'

/**
 * Navigate straight to a wallet section. The wallet is route-driven, so specs
 * no longer click tabs — each section has a real URL.
 */
export async function gotoWalletSection(page: Page, section = ''): Promise<void> {
  await page.goto(section ? `/wallet/${section}` : '/wallet')
}
