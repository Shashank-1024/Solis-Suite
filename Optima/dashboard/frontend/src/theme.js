export const initTheme = () => {
  const saved = localStorage.getItem('optima-theme') || 'dark';
  document.documentElement.classList.toggle('dark', saved === 'dark');
};

export const toggleTheme = () => {
  const isDarkNow = document.documentElement.classList.toggle('dark');
  localStorage.setItem('optima-theme', isDarkNow ? 'dark' : 'light');
  return isDarkNow;
};

export const isDark = () => document.documentElement.classList.contains('dark');
