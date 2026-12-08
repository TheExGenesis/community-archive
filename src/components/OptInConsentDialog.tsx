'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { DATA_POLICY_PATH } from '@/lib/terms'

interface OptInConsentDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => Promise<void> | void
  isLoading?: boolean
  error?: string | null
}

export function OptInConsentDialog({
  isOpen,
  onOpenChange,
  onConfirm,
  isLoading = false,
  error = null,
}: OptInConsentDialogProps) {
  const [agreed, setAgreed] = useState(false)
  const checkboxId = useId()

  useEffect(() => {
    if (!isOpen) {
      setAgreed(false)
    }
  }, [isOpen])

  const handleConfirm = async () => {
    if (!agreed || isLoading) return
    await onConfirm()
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Opt in to Community Archive</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <p className="text-sm text-muted-foreground">
            Opting in lets Community Archive preserve your public tweets and
            keep them up to date daily in our public database and API, and you
            can opt out or delete your data at any time.
          </p>

          <div className="flex items-start space-x-3 rounded-md border p-3">
            <Checkbox
              id={checkboxId}
              checked={agreed}
              onCheckedChange={(checked) => setAgreed(checked === true)}
              disabled={isLoading}
              className="mt-0.5"
            />
            <label
              htmlFor={checkboxId}
              className="cursor-pointer select-none text-sm leading-snug"
            >
              I agree to the{' '}
              <Link
                href={DATA_POLICY_PATH}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand underline hover:no-underline"
              >
                Data Policy
              </Link>
              .
            </label>
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
          >
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!agreed || isLoading}
            className="bg-brand text-brand-foreground hover:bg-brand/90"
          >
            {isLoading ? 'Opting in...' : 'Opt in'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
