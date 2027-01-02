export default function Player() {
  const [playing, setPlaying] = useState(false);
  const [track, setTrack] = useState(1);
  function previous() {
    setTrack(track === 1 ? 3 : track - 1);
  }
  function toggle() {
    setPlaying(!playing);
  }
  function next() {
    setTrack(track === 3 ? 1 : track + 1);
  }
  const title = track === 1 ? 'Night sky' : track === 2 ? 'Sunrise' : 'Drift';
  return (
    <screen width={320} height={240} style="background-color:#201936">
      <label style="left:20px;top:30px;width:280px;text-align:center;color:#D2B9FB;font-size:20px">
        {playing ? 'Playing' : 'Paused'}
      </label>
      <label style="left:20px;top:85px;width:280px;text-align:center;color:#FFFFFF;font-size:32px">
        {title}
      </label>
      <button
        style="left:15px;top:150px;width:80px;height:52px;border-radius:26px;background-color:#58477C"
        onClick={previous}
      >
        Prev
      </button>
      <button
        style="left:103px;top:150px;width:114px;height:52px;border-radius:26px;background-color:#E4C2FE;color:#201936"
        onClick={toggle}
      >
        {playing ? 'Pause' : 'Play'}
      </button>
      <button
        style="left:225px;top:150px;width:80px;height:52px;border-radius:26px;background-color:#58477C"
        onClick={next}
      >
        Next
      </button>
    </screen>
  );
}
