import { Monitor, Sun, Moon } from "lucide-react";
import { useTheme } from "../lib/theme";
import s from "./ThemeSwitch.module.scss";

const OPTIONS = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

export default function ThemeSwitch({ className = "" }) {
  const [theme, setTheme] = useTheme();

  return (
    <div className={`${s.switch} ${className}`} role="radiogroup" aria-label="Theme">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          className={s.option}
          onClick={(e) => setTheme(value, e)}
        >
          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}
