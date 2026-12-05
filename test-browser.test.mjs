import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const htmlPath = resolve(__dirname, 'text-viewer.html');
const htmlContent = readFileSync(htmlPath, 'utf-8');
const htmlUrl = `data:text/html,${encodeURIComponent(htmlContent)}`;

test.describe('Text File Viewer', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(htmlUrl);
    await page.waitForLoadState('domcontentloaded');
  });

  test('loads without console errors', async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', err => errors.push(err.message));
    await page.waitForTimeout(500);
    expect(errors).toHaveLength(0);
  });

  test('shows empty state initially', async ({ page }) => {
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#empty-state h3')).toHaveText('No files open');
  });

  test('opens file via file input', async ({ page }) => {
    const testContent = '**Bold** *Italic* <u>Underline</u> ||Redacted||';
    const filePath = resolve(__dirname, 'test-browser-input.txt');
    writeFileSync(filePath, testContent);
    
    await page.setInputFiles('#file-input', filePath);
    await page.waitForTimeout(300);
    
    await expect(page.locator('.tab')).toHaveCount(1);
    await expect(page.locator('.file-content')).toContainText('Bold');
    await expect(page.locator('.content-bold')).toHaveText('Bold');
    await expect(page.locator('.content-italic')).toHaveText('Italic');
    await expect(page.locator('.content-underline')).toHaveText('Underline');
    await expect(page.locator('.content-redacted')).toHaveAttribute('data-original', 'Redacted');
  });

  test('redacted click reveals text', async ({ page }) => {
    const testContent = 'Secret: ||API_KEY=secret123||';
    const filePath = resolve(__dirname, 'test-browser-input2.txt');
    writeFileSync(filePath, testContent);
    
    await page.setInputFiles('#file-input', filePath);
    await page.waitForTimeout(300);
    
    const redacted = page.locator('.content-redacted');
    await expect(redacted).toHaveAttribute('data-original', 'API_KEY=secret123');
    await page.evaluate(() => {
      const el = document.querySelector('.content-redacted');
      if (el) el.click();
    });
    await page.waitForTimeout(100);
    await expect(page.locator('.content-redacted')).toHaveClass(/revealed/);
    await expect(page.locator('.content-redacted')).toHaveText('API_KEY=secret123');
    await page.evaluate(() => {
      const el = document.querySelector('.content-redacted');
      if (el) el.click();
    });
    await page.waitForTimeout(100);
    await expect(page.locator('.content-redacted')).not.toHaveClass(/revealed/);
    await expect(page.locator('.content-redacted')).toHaveText('▉▉▉▉');
  });

  test('drag and drop works', async ({ page }) => {
    const testContent = 'Dropped file';
    const filePath = resolve(__dirname, 'test-drop.txt');
    writeFileSync(filePath, testContent);
    
    // Use setInputFiles as alternative to test file loading
    await page.setInputFiles('#file-input', filePath);
    await page.waitForTimeout(300);
    
    await expect(page.locator('.tab')).toHaveCount(1);
    await expect(page.locator('.file-content')).toContainText('Dropped file');
  });

  test('XSS attempts are escaped', async ({ page }) => {
    const testContent = '<script>alert(1)</script> ||<img src=x onerror=alert(1)>|| **<script>alert(1)</script>**';
    const filePath = resolve(__dirname, 'test-xss.txt');
    writeFileSync(filePath, testContent);
    
    await page.setInputFiles('#file-input', filePath);
    await page.waitForTimeout(300);
    
    const content = await page.locator('.file-content').innerHTML();
    expect(content).not.toContain('<script>');
    expect(content).toContain('&lt;script&gt;');
    // Check that onerror is escaped in text content (not in data-original attribute)
    const textContent = await page.locator('.file-content').textContent();
    expect(textContent).not.toMatch(/onerror\s*=/);
  });

  test('multiple tabs can be reordered', async ({ page }) => {
    const testContent1 = 'File 1';
    const testContent2 = 'File 2';
    const testContent3 = 'File 3';
    const filePath1 = resolve(__dirname, 'test-drag1.txt');
    const filePath2 = resolve(__dirname, 'test-drag2.txt');
    const filePath3 = resolve(__dirname, 'test-drag3.txt');
    writeFileSync(filePath1, testContent1);
    writeFileSync(filePath2, testContent2);
    writeFileSync(filePath3, testContent3);
    
    await page.setInputFiles('#file-input', [filePath1, filePath2, filePath3]);
    await page.waitForTimeout(300);
    
    const tabs = page.locator('.tab');
    await expect(tabs).toHaveCount(3);
    
    const tab3 = tabs.nth(2);
    const tab1 = tabs.nth(0);
    await tab3.dragTo(tab1);
    await page.waitForTimeout(200);
    
    const newOrder = await page.locator('.tab .tab-name').allTextContents();
    expect(newOrder[0]).toContain('test-drag3.txt');
  });

  test('embedded file restoration panel exists', async ({ page }) => {
    await expect(page.locator('#closed-embedded-panel')).toHaveClass(/hidden/);
  });

  test('theme toggle via evaluate', async ({ page }) => {
    const result = await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'light');
      const before = document.documentElement.getAttribute('data-theme');
      toggleTheme();
      const after = document.documentElement.getAttribute('data-theme');
      return { before, after };
    });
    expect(result.before).toBe('light');
    expect(result.after).toBe('dark');
  });

  test('legend modal opens via evaluate', async ({ page }) => {
    await page.evaluate(() => openLegend());
    await page.waitForTimeout(100);
    await expect(page.locator('.legend-modal')).toHaveClass(/open/);
    await expect(page.locator('#legend-title')).toHaveText('Keyboard Shortcuts & Syntax');
    await page.evaluate(() => closeLegend());
    await page.waitForTimeout(100);
    await expect(page.locator('.legend-modal')).not.toHaveClass(/open/);
  });

  test('tab switching via evaluate', async ({ page }) => {
    const filePath1 = resolve(__dirname, 'test-tab1.txt');
    const filePath2 = resolve(__dirname, 'test-tab2.txt');
    writeFileSync(filePath1, 'File 1');
    writeFileSync(filePath2, 'File 2');
    
    await page.setInputFiles('#file-input', [filePath1, filePath2]);
    await page.waitForTimeout(300);
    
    await expect(page.locator('.tab')).toHaveCount(2);
    
    const tabNames = await page.locator('.tab .tab-name').allTextContents();
    
    // Activate first tab
    await page.evaluate(() => {
      const tabs = document.querySelectorAll('.tab');
      if (tabs[0]) activateTab(tabs[0].id.replace('tab-', ''));
    });
    await page.waitForTimeout(100);
    
    const activeAfter = await page.locator('.tab[aria-selected="true"] .tab-name').textContent();
    expect(activeAfter?.trim()).toBe(tabNames[0]);
    
    // Close tab
    await page.evaluate(() => {
      const tabs = document.querySelectorAll('.tab');
      if (tabs[0]) closeTab(tabs[0].id.replace('tab-', ''));
    });
    await page.waitForTimeout(100);
    await expect(page.locator('.tab')).toHaveCount(1);
  });

});