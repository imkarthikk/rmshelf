import s from './EmptyState.module.scss';

export default function EmptyState({ icon, title, body, action }) {
  return (
    <div className={s.root}>
      {icon && <div className={s.icon}>{icon}</div>}
      {title && <h2 className={s.title}>{title}</h2>}
      {body && <p className={s.body}>{body}</p>}
      {action && <div className={s.action}>{action}</div>}
    </div>
  );
}
