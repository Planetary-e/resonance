// Debug emulator only. Read the same organizer ID displayed in Settings.
const port = process.argv[2];
const tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
const tab = tabs.find(item => new URL(item.url).hostname === 'localhost');
if (!tab) throw new Error('Pilot WebView missing');
const socket = new WebSocket(tab.webSocketDebuggerUrl);
const timeout = setTimeout(() => { throw new Error('Missing organizer ID'); }, 15000);
socket.onopen = () => read();
function read() {
  socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:"document.querySelector('details code')?.textContent"}}));
}
socket.onmessage = event => {
  const value = JSON.parse(event.data).result?.result?.value;
  if (!value) { setTimeout(read, 100); return; }
  console.log(value);
  clearTimeout(timeout);
  socket.close();
};
