export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function fail(message: string, status = 400): never { throw new HttpError(status, message); }
