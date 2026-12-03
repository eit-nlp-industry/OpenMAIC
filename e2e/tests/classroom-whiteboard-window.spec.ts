import { expect, test } from '../fixtures/base';
import { seedServerDocument, uniqueStageId } from '../fixtures/server-seed';
import { createSettingsStorage } from '../fixtures/test-data/settings';
import { defaultTheme } from '../fixtures/test-data/slide-theme';
import { TINY_MP4_BASE64 } from '../fixtures/test-data/tiny-video';

test('docks the classroom whiteboard without replacing or pausing the playing video', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(
    (settings) => {
      localStorage.setItem('maic:account:settings-storage', settings);
      localStorage.setItem('locale', 'en-US');
    },
    createSettingsStorage({ sidebarCollapsed: true }),
  );
  const stageId = uniqueStageId('e2e-whiteboard-window');
  const now = Date.now();
  await seedServerDocument(page, {
    stage: { id: stageId, name: 'Whiteboard and video', createdAt: now, updatedAt: now },
    scenes: [
      {
        id: 'scene-board',
        stageId,
        type: 'slide',
        title: 'Board',
        order: 0,
        actions: [],
        content: {
          type: 'slide',
          canvas: {
            id: 'slide-board',
            viewportSize: 1000,
            viewportRatio: 0.5625,
            background: { type: 'solid', color: '#ffffff' },
            theme: defaultTheme,
            elements: [
              {
                id: 'board-demo-video',
                type: 'video',
                src: 'data:video/mp4;base64,' + TINY_MP4_BASE64,
                left: 50,
                top: 50,
                width: 500,
                height: 281.25,
                rotate: 0,
                autoplay: false,
              },
            ],
          },
        },
      },
    ],
  });
  await page.goto(`/classroom/${stageId}`, { waitUntil: 'domcontentloaded' });
  const slide = page.getByTestId('classroom-slide-panel');
  const video = slide.locator('video');
  await expect(video).toBeVisible();
  await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true;
    element.loop = true;
    element.dataset.whiteboardTestVideo = 'original';
    await element.play();
  });

  await page.getByTitle('Open Whiteboard', { exact: true }).click();
  const board = page.getByTestId('classroom-whiteboard-panel');
  await expect(board).toBeVisible();
  const slideBox = (await slide.boundingBox())!;
  const boardBox = (await board.boundingBox())!;
  expect(boardBox.x).toBeGreaterThanOrEqual(slideBox.x + slideBox.width);
  await expect(video).toHaveAttribute('data-whiteboard-test-video', 'original');
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);

  await board.getByTestId('whiteboard-minimize').click();
  await expect(board).toBeHidden();
  await expect(video).toHaveAttribute('data-whiteboard-test-video', 'original');
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
});
