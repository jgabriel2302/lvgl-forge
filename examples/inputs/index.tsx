export default function Inputs() {
  const [level, changing] = useChannel('input.level', { initial: 50 });
  const [key, active] = useChannel('input.key', { initial: 0 });
  const [sample, fresh] = useChannel('input.sample', { initial: 20 });
  return (
    <screen>
      <label style="top:30px" suffix="%">
        {level}
      </label>
      <label style="top:70px" suffix=" key">
        {key}
      </label>
      <label style="top:110px" suffix=" units">
        {sample}
      </label>
    </screen>
  );
}
