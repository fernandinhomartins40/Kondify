const CAMINHOS = {
  check: 'M5 12l4 4L19 6',
  calendario: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
  comunidade:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-3a6 6 0 0 1 12 0v3M17 3a4 4 0 0 1 0 8M18 14a5 5 0 0 1 4 5v2',
  pix: 'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM21 15v2M15 21h2M20 20h1v1h-1z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  fechar: 'M5 5l14 14M19 5L5 19',
  documento: 'M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 16h8',
} as const;

export function IconeLanding({ nome }: { nome: keyof typeof CAMINHOS }) {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={CAMINHOS[nome]} />
    </svg>
  );
}
