import { Link } from 'react-router-dom';
import logo from '../soweb/assets/logo.svg';
import s from './Marca.module.css';

export function Marca({ para = '/' }: { para?: string }) {
  return (
    <Link to={para} className={s.marca} aria-label="Kondify, página inicial">
      <img src={logo} alt="" width={1257} height={320} />
    </Link>
  );
}
