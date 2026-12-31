// A run without a server: the page starts the project's worker, which runs the graph and hands back its files. A project's
// worker calls `serveRuns`; the editor calls `runInPage`.
import { downloadRoles, type AssetOutput } from './asset-downloads.ts';
import { messageOf, type CompletedRun, type Notify } from './project.ts';

export type PageFile = { bytes: Uint8Array<ArrayBuffer>; type: string };
/** What a worker makes of a graph. `viewer` and the asset outputs name files by their path in `files`. */
export type PageRun = { files: Record<string, PageFile>; viewer: string; assetOutputs: AssetOutput[] };
/** A finished run whose links are addresses in this page. `fileNames` gives each address the name to save it under. */
export type PageResult = Pick<CompletedRun, 'viewer' | 'assetOutputs'> & { fileNames: Record<string, string> };
type Answer = { event: string } | { run: PageRun } | { error: string };

/** How a worker writes a link to one of the run's files into a page of the run. The address exists only once the run is done. */
export const linkTo = (path: string) => 'run-file:' + path;

/** In a project's worker: run each graph the page posts, as its saved text. */
export function serveRuns(run: (text: string, notify: Notify) => Promise<PageRun>) {
  const answer = (message: Answer, transfer: Transferable[] = []) => self.postMessage(message, { transfer });
  self.addEventListener('message', async ({ data }: MessageEvent<string>) => {
    try {
      const made = await run(data, event => answer({ event }));
      answer({ run: made }, Object.values(made.files).map(file => file.bytes.buffer));
    } catch (error) { answer({ error: messageOf(error) }); }
  });
}

/** The addresses of a run's files. The viewer's links to the others become theirs. */
export function publishRun({ files, viewer, assetOutputs }: PageRun): PageResult {
  // They stay valid until the page closes, because a viewer opened in another tab still downloads from them.
  const publish = (part: BlobPart, type: string) => URL.createObjectURL(new Blob([part], { type }));
  const page = files[viewer];
  if (!page) throw new Error('The run has no ' + viewer);
  const others = Object.entries(files).filter(([path]) => path !== viewer);
  const addresses = new Map(others.map(([path, { bytes, type }]) => [path, publish(bytes, type)]));
  const html = new TextDecoder().decode(page.bytes).replace(/run-file:([\w.-]+)/g, (link, path: string) => addresses.get(path) ?? link);
  const address = (path: string) => {
    const found = addresses.get(path);
    if (!found) throw new Error('The run has no ' + path);
    return found;
  };
  return {
    viewer: publish(html, page.type),
    assetOutputs: assetOutputs.map(output => {
      const links: AssetOutput = { key: output.key };
      for (const role of downloadRoles) if (output[role]) links[role] = address(output[role]);
      return links;
    }),
    fileNames: Object.fromEntries([...addresses].map(([path, url]) => [url, path])),
  };
}

/** In the page: run the graph in a new worker. Aborting stops it at once, in the middle of a computation too. */
export async function runInPage(worker: URL, text: string, notify: Notify, signal: AbortSignal): Promise<PageResult> {
  signal.throwIfAborted();
  const running = new Worker(worker, { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<PageRun>();
  const stop = () => reject(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  running.addEventListener('message', ({ data }: MessageEvent<Answer>) => {
    if ('event' in data) notify(data.event);
    else if ('run' in data) resolve(data.run);
    else reject(new Error(data.error));
  });
  running.addEventListener('error', event => reject(new Error(event.message || 'The page could not load what runs this workflow. Reload it and try again.')));
  running.postMessage(text);
  try { return publishRun(await promise); }
  finally {
    signal.removeEventListener('abort', stop);
    running.terminate();
  }
}
