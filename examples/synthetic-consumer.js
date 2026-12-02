import { ProjectButton } from './synthetic-project/src/ProjectButton.js'

// This consumer knows the synthetic project. Handoff data never chooses an import.
export function mountSyntheticConsumer(root, handoff) {
  const { document: design, componentMapping } = handoff
  if (design.documentId !== 'proto-projects-edit' || componentMapping?.schemaVersion !== 1) {
    throw new Error('Expected the synthetic project handoff with component mappings')
  }
  const mapped = new Set()
  for (const { elementId, sourcePath, exportName } of componentMapping.matches) {
    if (sourcePath !== 'src/ProjectButton.js' || exportName !== ProjectButton.name) {
      throw new Error(`Unexpected synthetic component reference for ${elementId}`)
    }
    mapped.add(elementId)
  }
  const screens = new Map(design.screens.map((screen) => [screen.id, screen]))
  for (const screen of screens.values()) {
    for (const element of screen.elements) {
      if (element.kind === 'button' && !mapped.has(element.id)) throw new Error(`Missing synthetic reference for ${element.id}`)
    }
  }

  function show(screenId) {
    const screen = screens.get(screenId)
    const nodes = screen.elements.map((element) => {
      if (element.kind === 'button') {
        return ProjectButton({
          label: element.text,
          onActivate: element.targetScreenId ? () => show(element.targetScreenId) : undefined
        })
      }
      const node = document.createElement(element.kind === 'heading' ? 'h1' : 'p')
      node.textContent = element.text
      return node
    })
    root.replaceChildren(...nodes)
  }
  show(design.entryScreenId)
}
