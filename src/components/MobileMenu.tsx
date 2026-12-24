'use client'
import { usePreviewSession } from '@/components/PreviewSession'

import Link from 'next/link'
import { useNavigationAudience } from '@/components/NavigationAudience'
import { LocalAdminMenu } from '@/components/LocalAdminMenu'
import { isClientDevLoginEnabled } from '@/lib/clientDevLogin'
import {
  Bookmark,
  FileText,
  LogIn,
  LogOut,
  Settings,
  Shield,
  UserRound,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuthAndArchive } from '@/hooks/useAuthAndArchive'
import { createBrowserClient } from '@/utils/supabase'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import RecoverableAvatar from '@/components/RecoverableAvatar'
import { userProfileHref } from '@/lib/navigation'
import { capturePostHogEvent } from '@/lib/posthog'

export default function MobileMenu() {
  const preview = usePreviewSession()
  const { isAdmin, localPreview } = useNavigationAudience()
  const { userMetadata } = useAuthAndArchive()
  const isDevLoginEnabled = isClientDevLoginEnabled()
  const profileHref = userProfileHref(
    userMetadata?.user_name,
    userMetadata?.provider_id,
  )
  const avatarUrl = userMetadata?.avatar_url

  const handleSignOut = async () => {
    capturePostHogEvent('navigation_item_clicked', {
      destination: 'sign_out',
      surface: 'account_menu',
      already_active: false,
    })
    if (preview.enabled && preview.view !== 'actual') {
      preview.setView('signed-out')
      return
    }
    const supabase = createBrowserClient()
    const { error } = await supabase.auth.signOut()

    if (!error) {
      window.location.href = '/'
    }
  }

  if (localPreview && preview.view === 'actual')
    return <LocalAdminMenu active={localPreview === 'admin'} />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          aria-label="Open account menu"
          className="overflow-hidden rounded-full"
        >
          {userMetadata ? (
            <RecoverableAvatar
              accountId={String(userMetadata.provider_id ?? '')}
              avatarUrl={avatarUrl}
              displayName={userMetadata.user_name || 'ME'}
              className="h-9 w-9"
              imageClassName="object-cover"
              fallbackClassName="text-xs font-semibold"
              fallbackLength={2}
            />
          ) : (
            <UserRound className="h-5 w-5" />
          )}
          <span className="sr-only">Open account menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-56 rounded-lg p-2"
      >
        {userMetadata ? (
          <>
            <DropdownMenuItem asChild>
              <Link
                href={profileHref}
                onClick={() =>
                  capturePostHogEvent('navigation_item_clicked', {
                    destination: 'user_profile',
                    surface: 'account_menu',
                    already_active: false,
                  })
                }
                className="cursor-pointer gap-3 py-2.5"
              >
                <UserRound className="h-4 w-4" />
                Profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link
                href="/me/saved"
                onClick={() =>
                  capturePostHogEvent('navigation_item_clicked', {
                    destination: 'saved',
                    surface: 'account_menu',
                    already_active: false,
                  })
                }
                className="cursor-pointer gap-3 py-2.5"
              >
                <Bookmark className="h-4 w-4" />
                Saved
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link
                href="/settings"
                onClick={() =>
                  capturePostHogEvent('navigation_item_clicked', {
                    destination: 'settings',
                    surface: 'account_menu',
                    already_active: false,
                  })
                }
                className="cursor-pointer gap-3 py-2.5"
              >
                <Settings className="h-4 w-4" />
                Settings
              </Link>
            </DropdownMenuItem>
            {isAdmin && (
              <>
                <DropdownMenuItem asChild>
                  <Link
                    href="/admin"
                    className="cursor-pointer gap-3 py-2.5"
                  >
                    <Shield className="h-4 w-4" />
                    Admin dashboard
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link
                    href="/admin/unlisted"
                    className="cursor-pointer gap-3 py-2.5"
                  >
                    <FileText className="h-4 w-4" />
                    Unlisted posts
                  </Link>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem
              className="cursor-pointer gap-3 py-2.5"
              onSelect={() => void handleSignOut()}
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem asChild>
            <Link
              href="/login"
              onClick={(event) => {
                if (preview.enabled && !isDevLoginEnabled) {
                  event.preventDefault()
                  preview.setView('signed-in')
                }
                capturePostHogEvent('navigation_item_clicked', {
                  destination: 'sign_in',
                  surface: 'account_menu',
                  already_active: false,
                })
              }}
              className="cursor-pointer gap-3 py-2.5"
            >
              <LogIn className="h-4 w-4" />
              Sign in
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
