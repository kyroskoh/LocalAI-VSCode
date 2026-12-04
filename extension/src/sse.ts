/**
 * Minimal Server-Sent Events parser for OpenAI-compatible streaming responses.
 * Feed it decoded text chunks; it returns the `data:` payload of each complete event.
 */
export class SseParser {
  private buffer = '';
  private dataLines: string[] = [];

  feed(chunk: string): string[] {
    this.buffer += chunk;
    const events: string[] = [];
    let idx: number;
    while ((idx = this.buffer.search(/\r\n|\n|\r/)) !== -1) {
      const line = this.buffer.slice(0, idx);
      // A lone '\r' at the end of the buffer might be the first half of '\r\n': wait for more input.
      if (this.buffer[idx] === '\r' && idx === this.buffer.length - 1) {
        break;
      }
      const sepLen = this.buffer.startsWith('\r\n', idx) ? 2 : 1;
      this.buffer = this.buffer.slice(idx + sepLen);
      this.handleLine(line, events);
    }
    return events;
  }

  /** Flush a trailing event that was not terminated by a blank line. */
  end(): string[] {
    const events: string[] = [];
    if (this.buffer.length > 0) {
      this.handleLine(this.buffer, events);
      this.buffer = '';
    }
    this.dispatch(events);
    return events;
  }

  private handleLine(line: string, events: string[]): void {
    if (line === '') {
      this.dispatch(events);
      return;
    }
    if (line.startsWith(':')) {
      return; // comment / keep-alive
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'data') {
      this.dataLines.push(value);
    }
  }

  private dispatch(events: string[]): void {
    if (this.dataLines.length > 0) {
      events.push(this.dataLines.join('\n'));
      this.dataLines = [];
    }
  }
}
