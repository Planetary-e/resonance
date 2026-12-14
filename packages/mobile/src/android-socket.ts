// Exposed only to the packaged, navigation-blocked background worker.
interface NativeSocket {
  open(id:number): void;
  send(text:string): void;
  close(code:number, reason:string): void;
}

declare global { interface Window { VolunteerTransport: NativeSocket } }

export function installVolunteerSocket() {
  const transport = window.VolunteerTransport;
  let current: WorkerSocket | undefined;
  let generation = 0;
  class WorkerSocket {
    static OPEN = 1;
    readyState = 0;
    onopen?: () => void;
    onmessage?: (event: {data:string}) => void;
    onclose?: (event: {code:number;reason:string}) => void;
    constructor() { current = this; transport.open(++generation); }
    send(text:string) { transport.send(text); }
    close(code = 1000, reason = '') { this.readyState = 2; transport.close(code,reason); }
  }
  Object.assign(window, {WebSocket: WorkerSocket, volunteerSocketEvent(id:number, type:string, data:string, code:number) {
    if (id !== generation || !current) return;
    if (type === 'open') { current.readyState = 1; current.onopen?.(); }
    else if (type === 'message') current.onmessage?.({data});
    else if (type === 'close') { current.readyState = 3; current.onclose?.({code,reason:data}); }
  }});
}
