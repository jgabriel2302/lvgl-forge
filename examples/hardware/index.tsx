import { useLevel } from './driver.ts';
export default function App() {
  const { level, setLevel } = useLevel();
  return (
    <screen width={240} height={240}>
      <button onClick={() => setLevel(4)}>Set</button>
    </screen>
  );
}
