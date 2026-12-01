import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { OptimizedImage } from './OptimizedImage'

describe('OptimizedImage', () => {
  it('defaults to lazy async loading and reserves layout space', () => {
    render(
      <OptimizedImage
        src="/assets/course.webp"
        alt="Course"
        width={800}
        height={450}
        sizes="100vw"
      />,
    )
    const image = screen.getByRole('img', { name: 'Course' })
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('decoding', 'async')
    expect(image).toHaveAttribute('width', '800')
    expect(image).toHaveAttribute('height', '450')
    expect(image).toHaveAttribute('sizes', '100vw')
  })

  it('uses eager high priority only for explicitly prioritized images', () => {
    render(<OptimizedImage src="/assets/hero.webp" alt="Hero" priority width={1200} height={800} />)
    const image = screen.getByRole('img', { name: 'Hero' })
    expect(image).toHaveAttribute('loading', 'eager')
    expect(image).toHaveAttribute('fetchpriority', 'high')
  })
})
