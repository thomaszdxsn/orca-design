export function ProjectButton({ label, onActivate }) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.disabled = !onActivate
  if (onActivate) button.addEventListener('click', onActivate)
  return button
}
