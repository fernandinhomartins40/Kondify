import { Link } from 'react-router-dom';
import s from './Marca.module.css';

export function Marca({ para = '/' }: { para?: string }) {
  return (
    <Link to={para} className={s.marca} aria-label="Kondify, página inicial">
      <img src="/icons/icon-192.png" alt="" width={32} height={32} />
      <span>Kondify</span>
    </Link>
  );
}
