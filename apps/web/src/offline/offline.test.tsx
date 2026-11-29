import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AvisoOffline, TEXTO_OFFLINE } from './AvisoOffline';

describe('AvisoOffline', () => {
  it('aparece sem rede e some quando a rede volta', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<AvisoOffline />);
    expect(screen.getByRole('status')).toHaveTextContent(TEXTO_OFFLINE);
    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(TEXTO_OFFLINE)).not.toBeInTheDocument();
  });
});
