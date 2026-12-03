import { Link } from "react-router-dom";
import Logo from "../components/shell/Logo";
import s from "../components/shell/Shell.module.scss";

export default function NoMatch() {
  return (
    <main className={s.message}>
      <Logo className={s.messageLogo} />
      <p className={s.messageCode}>404</p>
      <h1>This page doesn’t exist</h1>
      <p>The link may be broken, or the page may have moved.</p>
      <Link to="/" className={s.messageAction}>Go home</Link>
    </main>
  );
}
