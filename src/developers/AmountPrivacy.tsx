import { createContext, useContext } from 'react';
import { money } from '../../shared/developerMoney';
export const AmountPrivacy = createContext({ hidden: false, hide: (_hidden: boolean) => {} });
export function readPrivacy() {
  try {
    return sessionStorage.getItem('mh.hideAmounts') === 'yes';
  } catch {
    return false;
  }
}
export function useAmounts() {
  const { hidden, hide } = useContext(AmountPrivacy);
  return { hidden, hide, money: hidden ? () => '••••••' : money };
}
export function ReviewAmounts() {
  const { hide } = useAmounts();
  return (
    <button className="try" onClick={() => hide(false)}>
      Show amounts to review
    </button>
  );
}
