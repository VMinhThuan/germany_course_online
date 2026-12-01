import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { parseYouTubeVideoId, YouTubeLessonPlayer } from './youtube-lesson-player'

describe('YouTubeLessonPlayer', () => {
  it('shows the privacy-enhanced YouTube player and thumbnail immediately', () => {
    const video = { provider: 'YOUTUBE' as const, videoId: 'lamg3tUwct4' }
    render(<YouTubeLessonPlayer video={video} title="Begrüßung und Abschied" />)

    const player = screen.getByTitle('Begrüßung und Abschied')
    expect(player).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/lamg3tUwct4?rel=0',
    )
    expect(player).toHaveAttribute('loading', 'lazy')
    expect(screen.queryByRole('button', { name: /Tải video:/ })).not.toBeInTheDocument()
  })

  it('does not render an iframe for an invalid API video ID', () => {
    const video = { provider: 'YOUTUBE' as const, videoId: 'bad-id' }
    const { container } = render(<YouTubeLessonPlayer video={video} title="Lesson" />)

    expect(container).toBeEmptyDOMElement()
  })

  it('renders an eager preview without moving focus', () => {
    const video = { provider: 'YOUTUBE' as const, videoId: 'lamg3tUwct4' }
    render(<YouTubeLessonPlayer eager video={video} title="Preview" />)

    expect(screen.getByTitle('Preview')).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/lamg3tUwct4?rel=0',
    )
    expect(screen.getByTitle('Preview')).toHaveAttribute('loading', 'eager')
    expect(document.activeElement).not.toBe(screen.getByTitle('Preview'))
  })

  it('refreshes an expiring Cloudinary playback URL once after a playback error', () => {
    const onPlaybackError = vi.fn()
    render(
      <YouTubeLessonPlayer
        video={{
          provider: 'CLOUDINARY',
          assetId: 'asset-1',
          url: 'https://media.example.test/video?expires_at=1',
        }}
        title="Lesson video"
        onPlaybackError={onPlaybackError}
      />,
    )

    const player = screen.getByLabelText('Lesson video')
    fireEvent.error(player)
    fireEvent.error(player)

    expect(onPlaybackError).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/tải lại bài học/i)).toBeInTheDocument()
  })
})

describe('parseYouTubeVideoId', () => {
  it.each([
    ['lamg3tUwct4', 'lamg3tUwct4'],
    ['https://youtu.be/lamg3tUwct4?t=8', 'lamg3tUwct4'],
    ['https://www.youtube.com/watch?v=lamg3tUwct4', 'lamg3tUwct4'],
    ['https://youtube.com/shorts/lamg3tUwct4', 'lamg3tUwct4'],
  ])('extracts a video ID from %s', (input, expected) => {
    expect(parseYouTubeVideoId(input)).toBe(expected)
  })

  it('rejects non-YouTube hosts and malformed IDs', () => {
    expect(parseYouTubeVideoId('https://example.com/watch?v=lamg3tUwct4')).toBeNull()
    expect(parseYouTubeVideoId('https://youtube.com/watch?v=bad')).toBeNull()
  })
})
