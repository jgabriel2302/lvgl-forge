export default function Stopwatch() {
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setSeconds((prev) => (prev >= 60 ? 0 : prev + 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);
  const progress = (seconds * 100) / 60;
  return (
    <screen width={480} height={480} shape="round" style="background-color:#101829">
      <label style="left:100px;top:72px;width:280px;text-align:center;color:#90DCCD;font-size:20px">
        SECONDS
      </label>
      <arc style="left:135px;top:115px" size={210} value={progress} />
      <label style="left:155px;top:193px;width:170px;text-align:center;color:#FFFFFF;font-size:48px">
        {seconds}
      </label>
      <button
        style="left:154px;top:337px;width:172px;height:56px;border-radius:28px;background-color:#51E2C2;color:#102337"
        onClick={() => setRunning(!running)}
      >
        {running ? 'Pause' : 'Start'}
      </button>
    </screen>
  );
}
