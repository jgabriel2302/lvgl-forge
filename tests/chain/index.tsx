import { api } from './api.ts';
export default function Chain() {
  const [status, setStatus] = useState(0);
  async function run() {
    try {
      const id = await api.lookup();
      const ready = await api.read(id + 1);
      setStatus(ready ? 1 : 2);
    } catch {
      setStatus(-1);
    } finally {
      setStatus(status + 10);
    }
  }
  function stop() {
    cancelRequest(api.lookup);
  }
  return (
    <screen>
      <button onClick={run}>Go</button>
      <button onClick={stop}>Stop</button>
      <label>{status}</label>
    </screen>
  );
}
