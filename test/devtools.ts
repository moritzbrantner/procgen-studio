/** Where three.js announces its renderers and scenes (`detail`) when a page has it. A test puts an EventTarget there to look inside. */
export type Devtools = { addEventListener(type: 'observe', listener: (event: CustomEvent) => void): void };
