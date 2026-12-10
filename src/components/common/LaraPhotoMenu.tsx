import { useEffect, useRef, useState } from 'react'
import { DropdownMenu as Menu } from 'radix-ui'
import { Check, ChevronDown, ImagePlus, Shuffle, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import {
  MAX_CUSTOM_PHOTOS,
  SHUFFLE,
  addCustomPhoto,
  faceZoomStyle,
  removeCustomPhoto,
  setPhotoChoice,
  shrinkImage,
  useLaraPhoto,
  useLaraPhotos,
  usePhotoChoice,
  type LaraPhoto,
} from '@/lib/laraPhotos'
import { getAppName, useAppName } from '@/lib/appName'

/** A small round crop of a photo, centred on the face. */
function FaceThumb({ photo, className }: { photo: LaraPhoto; className?: string }) {
  return (
    <span className={cn('block shrink-0 overflow-hidden rounded-full bg-muted', className)}>
      <img src={photo.src} alt="" style={faceZoomStyle(photo, 1.4)} className="size-full object-cover" draggable={false} loading="lazy" />
    </span>
  )
}

function PhotoItem({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <Menu.RadioItem
      value={value}
      className="relative flex cursor-default items-center gap-3 rounded-md py-1.5 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground"
    >
      {children}
      <Menu.ItemIndicator className="absolute right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Check className="size-3.5" />
      </Menu.ItemIndicator>
    </Menu.RadioItem>
  )
}

/**
 * Settings → General → Lara photo: a compact dropdown to pick the photo used for
 * the logo, sign-in screen and Face ID screen, or add your own (kept on this device).
 */
export function LaraPhotoMenu() {
  const appName = useAppName()
  const choice = usePhotoChoice()
  const photos = useLaraPhotos()
  const current = useLaraPhoto()
  const fileInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Blob | null>(null)

  const builtIn = photos.filter((p) => !p.custom)
  const mine = photos.filter((p) => p.custom)
  const currentIsMine = mine.some((p) => p.id === choice)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return toast.error('That file isn’t a photo.')
    try {
      setDraft(await shrinkImage(file))
    } catch {
      toast.error('Couldn’t open that photo. Try a JPEG or PNG.')
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-11 w-[210px] justify-start gap-2.5 pl-1.5" aria-label={`${appName} photo: ${choice === SHUFFLE ? 'New one each day' : current.label}`}>
            {choice === SHUFFLE ? (
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12">
                <Shuffle className="size-4 text-primary" />
              </span>
            ) : (
              <FaceThumb photo={current} className="size-8" />
            )}
            <span className="min-w-0 flex-1 truncate text-left">{choice === SHUFFLE ? 'New one each day' : current.label}</span>
            <ChevronDown className="size-4 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-[min(62vh,460px)] w-64 rounded-xl p-1.5">
          <Menu.RadioGroup value={choice} onValueChange={setPhotoChoice}>
            <PhotoItem value={SHUFFLE}>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12">
                <Shuffle className="size-4 text-primary" />
              </span>
              <span>
                New one each day
                <span className="block text-xs text-muted-foreground">Shuffles all {photos.length} photos</span>
              </span>
            </PhotoItem>
            <DropdownMenuLabel className="px-2 pt-2.5 pb-1 text-xs text-muted-foreground">Built-in photos</DropdownMenuLabel>
            {builtIn.map((p) => (
              <PhotoItem key={p.id} value={p.id}>
                <FaceThumb photo={p} className="size-9" />
                {p.label}
              </PhotoItem>
            ))}
            {mine.length > 0 && <DropdownMenuLabel className="px-2 pt-2.5 pb-1 text-xs text-muted-foreground">Your photos</DropdownMenuLabel>}
            {mine.map((p) => (
              <PhotoItem key={p.id} value={p.id}>
                <FaceThumb photo={p} className="size-9" />
                {p.label}
              </PhotoItem>
            ))}
          </Menu.RadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={mine.length >= MAX_CUSTOM_PHOTOS}
            onSelect={() => fileInput.current?.click()}
            className="gap-3 py-2 pl-1.5"
          >
            <span className="flex size-9 items-center justify-center rounded-full border border-dashed">
              <ImagePlus className="size-4" />
            </span>
            Add your own photo…
          </DropdownMenuItem>
          {currentIsMine && (
            <DropdownMenuItem
              variant="destructive"
              className="gap-3 py-2 pl-1.5"
              onSelect={() =>
                removeCustomPhoto(choice).then(
                  () => toast.success('Photo removed'),
                  () => toast.error('Couldn’t remove that photo'),
                )
              }
            >
              <span className="flex size-9 items-center justify-center">
                <Trash2 className="size-4" />
              </span>
              Remove this photo
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void onFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <FrameDialog blob={draft} onClose={() => setDraft(null)} />
    </>
  )
}

/** After picking a photo: tap the face so the small circles centre on it, then save. */
function FrameDialog({ blob, onClose }: { blob: Blob | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [face, setFace] = useState({ x: 50, y: 40 })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    setFace({ x: 50, y: 40 })
    return () => URL.revokeObjectURL(u)
  }, [blob])

  const pick = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setFace({
      x: Math.min(98, Math.max(2, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.min(98, Math.max(2, ((e.clientY - r.top) / r.height) * 100)),
    })
  }

  const save = async () => {
    if (!blob) return
    setSaving(true)
    try {
      await addCustomPhoto(blob, face)
      toast.success('Photo added', { description: `It’s now your ${getAppName()} photo on this device.` })
      onClose()
    } catch (e) {
      toast.error(e instanceof Error && e.message.startsWith('You can') ? e.message : 'Couldn’t save that photo on this device.')
    } finally {
      setSaving(false)
    }
  }

  const preview: LaraPhoto | null = url ? { id: 'draft', label: '', src: url, face } : null

  return (
    <Dialog open={!!blob} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Frame your photo</DialogTitle>
          <DialogDescription>Tap the face so the logo and Face ID circle centre on it. Your photo stays on this device and is never uploaded.</DialogDescription>
        </DialogHeader>
        {preview && (
          <div className="flex flex-col items-center gap-4">
            <button
              type="button"
              onPointerDown={pick}
              aria-label="Tap where the face is"
              className="relative block max-w-full cursor-crosshair overflow-hidden rounded-xl touch-none"
            >
              <img src={preview.src} alt="" className="block max-h-[46dvh] w-auto max-w-full" draggable={false} />
              <span
                className="pointer-events-none absolute size-14 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,.35)]"
                style={{ left: `${face.x}%`, top: `${face.y}%` }}
              />
            </button>
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <FaceThumb photo={preview} className="size-14 ring-2 ring-primary/60" />
              How it’ll look
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save photo'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
