'use client'

import { useEffect } from 'react'

// The article's charts, maps, citation sidebar and tweet cards are drawn by one
// generated module. It runs on every mount so navigating back inside the site
// redraws them, and removes its listeners on unmount.
export default function ArticleScript() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.tpotcw')
    if (!root) return
    let active = true
    let cleanup: (() => void) | undefined
    void import('./drawArticle').then((module) => {
      if (active) cleanup = module.default(root)
    })
    return () => {
      active = false
      cleanup?.()
    }
  }, [])
  return null
}
