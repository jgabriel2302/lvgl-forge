export default function Interval() {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(1);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setProgress((prev) => (prev >= 100 ? 0 : prev + 1));
    }, 150);
    return () => clearInterval(timer);
  }, [running]);

  return (
    <screen>
      <arc style="left:180px; top:120px" value={progress} />
      <button
        style="left:150px; top:310px; width:180px; height:56px"
        onClick={() => setRunning(!running)}
      >
        {running ? 'Pause' : 'Start'}
      </button>
    </screen>
  );
}
