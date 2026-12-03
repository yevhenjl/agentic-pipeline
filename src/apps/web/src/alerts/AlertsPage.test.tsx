import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import RootLayout from '../../app/layout'
import { AlertsPage } from './AlertsPage'

describe('AlertsPage', () => {
  test('renders the Price alerts heading inside a main landmark', () => {
    render(<AlertsPage />)
    const main = screen.getByRole('main')
    expect(main).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Price alerts', level: 1 })).toBeInTheDocument()
  })
})

describe('RootLayout', () => {
  test('wraps the page in <div id="root"> so the shared smoke test finds it', () => {
    const html = renderToStaticMarkup(
      <RootLayout>
        <AlertsPage />
      </RootLayout>,
    )
    expect(html).toContain('<div id="root"><main')
    expect(html).toContain('Price alerts')
  })
})
