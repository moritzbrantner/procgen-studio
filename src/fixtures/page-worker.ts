// A page worker for page-run.test.ts: a made-up project whose run counts the letters of its graph.
import { linkTo, serveRuns } from '../page-run.ts';

const file = (text: string, type: string) => ({ bytes: new TextEncoder().encode(text), type });

serveRuns(async (text, notify) => {
  if (!text) throw new Error('Nothing to count');
  notify('Counting');
  if (text === 'forever') for (;;);
  return {
    files: { 'count.txt': file(String(text.length), 'text/plain'), 'view.html': file(`<a href="${linkTo('count.txt')}">${linkTo('other.txt')}</a>`, 'text/html') },
    viewer: 'view.html', assetOutputs: [{ key: 'count', archive: 'count.txt' }],
  };
});
