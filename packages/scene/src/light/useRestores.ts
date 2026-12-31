import { useThree } from '@react-three/fiber'
import { useEffect, useState } from 'react'

/**
 * How many times the browser has taken the graphics card away and given it back: after a long sleep,
 * or when another page asks for too much. Three brings back by itself what it was given (shapes and
 * pictures), but not what was drawn there once, so whoever draws something once does it again.
 */
export function useRestores(): number {
  const canvas = useThree((state) => state.gl.domElement)
  const [count, setCount] = useState(0)
  useEffect(() => {
    const onRestored = () => setCount((before) => before + 1)
    canvas.addEventListener('webglcontextrestored', onRestored)
    return () => canvas.removeEventListener('webglcontextrestored', onRestored)
  }, [canvas])
  return count
}
