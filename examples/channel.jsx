export default function App() {
  const [level, recent] = useChannel('sensor.level', {
    initial: 50,
    timeout: 2000,
    previewMin: 5,
    previewMax: 100,
    previewStep: 5,
  });
  return (
    <screen>
      {recent && <arc value={level} />}
      <label style="top:140px">{level}</label>
    </screen>
  );
}
