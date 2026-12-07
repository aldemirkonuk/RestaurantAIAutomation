/**
 * State-of-the-Art WebSocket Provider
 * ====================================
 * Production-grade real-time communication with:
 * - Automatic reconnection with exponential backoff
 * - Connection state machine
 * - Event-driven architecture with TypeScript
 * - Optimistic updates support
 * - Heartbeat/ping-pong for connection health
 * - Message queuing during disconnection
 * - React Query integration for cache invalidation
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  useMemo,
  type ReactNode,
} from 'react'
import type { Socket } from 'socket.io-client'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { errorTracking } from './error-tracking'
import { queryKeys } from './query-keys'
import { onSessionRenewed } from './sessionRenewed'

// =============================================================================
// TYPES & INTERFACES
// =============================================================================

/** WebSocket connection states */
enum ConnectionState {
  DISCONNECTED = 'disconnected',
  CONNECTING = 'connecting',
  CONNECTED = 'connected',
  RECONNECTING = 'reconnecting',
  ERROR = 'error',
}

/** Event types from server */
export interface ServerEvents {
  'connection:success': { message: string; timestamp: string }
  'stock:updated': StockUpdatedEvent
  'stock:low': LowStockAlertEvent
  'order:created': OrderCreatedEvent
  'order:status_changed': OrderStatusChangedEvent
  'notification:new': NotificationEvent
  'report:ready': ReportReadyEvent
  'calendar:event_created': CalendarEventCreatedEvent
  'calendar:event_updated': CalendarEventUpdatedEvent
  'conversation:updated': ConversationUpdatedEvent
  'conversation:summary_updated': ConversationSummaryUpdatedEvent
  'system:message': SystemMessageEvent
  'event:new': EventRow
  'heartbeat': { timestamp: string }
}

export interface EventRow {
  id: string
  restaurant_id: string
  user_id: string | null
  event_type: string
  source_page: string
  payload: Record<string, unknown>
  schema_version: number
  idempotency_key: string | null
  trace_id: string | null
  correlation_id: string | null
  created_at: string
}

/** Event payloads */
export interface StockUpdatedEvent {
  event: 'StockUpdated'
  data: {
    inventory_id: string
    restaurant_id: string
    wine_name: string
    stock_before: number
    stock_after: number
  }
  timestamp: string
}

/**
 * Which cached queries a single `stock:updated` event genuinely invalidates.
 *
 * The handler used to blanket-invalidate `['inventory']`, `['dashboard']` and
 * `['wines']`, so one bottle moving anywhere refetched the inventory table, the
 * dashboard and the wine library — including the row a manager was mid-way
 * through reading. This narrows it to what the payload can honestly justify.
 *
 * Shape of the rule, and why it is a deny-list rather than an allow-list: an
 * `['inventory', …]` subtree nobody has classified yet returns `true` and gets
 * refreshed. An unknown query must cost a refetch, never be silently skipped —
 * skipping is how a stale row gets reported as a fresh one.
 *
 * What is deliberately NOT matched:
 *  - `['wines', …]` — the master wine library (`master_wine_library`). Its read
 *    model carries no stock and no restaurant scope (wines.service.ts `mapWine`,
 *    services/api/types.ts `Wine`), so a stock change cannot alter a field of it.
 *  - `['inventory','unmapped-toast', …]` — Toast GUID mapping, independent of stock.
 *  - `['inventory','receipt-depth', …]` — procurement documents for an order.
 *
 * Restaurant scoping is applied only to key shapes known to carry a restaurant
 * id at index 2. A client can sit in more than one `restaurant:*` room (the
 * gateway joins the JWT's restaurant on connect *and* the active one on
 * subscribe), so events for a restaurant the user is not looking at do arrive.
 * When the payload has no `restaurant_id` the scope condition is dropped, not
 * failed — a missing field must widen the refresh, never mute it.
 */
export function isQueryAffectedByStockUpdate(
  queryKey: readonly unknown[],
  data: Partial<StockUpdatedEvent['data']> | undefined,
): boolean {
  if (queryKey[0] !== 'inventory') return false

  const segment = queryKey[1]
  if (segment === 'unmapped-toast' || segment === 'receipt-depth') return false

  const restaurantId =
    typeof data?.restaurant_id === 'string' && data.restaurant_id.length > 0
      ? data.restaurant_id
      : null
  const inventoryId =
    typeof data?.inventory_id === 'string' && data.inventory_id.length > 0
      ? data.inventory_id
      : null

  // `['inventory','list',restaurantId,filters]`, `['inventory','summary',restaurantId]`,
  // `['inventory','low-stock',restaurantId]` — see lib/query-keys.ts.
  if (segment === 'list' || segment === 'summary' || segment === 'low-stock') {
    return restaurantId === null || queryKey[2] === restaurantId
  }

  // `['inventory','activity',inventoryId]` — the per-row ledger feed. This is the
  // only query in the app keyed by a single inventory row; every other view of a
  // row lives inside the one big list query, which is why a stock event still
  // has to invalidate that whole list.
  if (segment === 'activity') {
    return inventoryId === null || queryKey[2] === inventoryId
  }

  // e.g. `['inventory','sommelier-context']` — derived from live stock but
  // carrying no restaurant id, so it cannot be scoped any further than this.
  return true
}

export interface LowStockAlertEvent {
  event: 'LowStockAlert'
  data: {
    inventory_id: string
    restaurant_id: string
    wine_name: string
    stock_after: number
    threshold: number
    urgency: 'low' | 'medium' | 'high' | 'critical'
    estimated_stockout_days: number
  }
  timestamp: string
}

export interface OrderCreatedEvent {
  event: 'OrderCreated'
  data: {
    order_id: string
    wine_name: string
    quantity: number
    provider_name: string
    target_price: number
  }
  timestamp: string
}

export interface OrderStatusChangedEvent {
  event: 'OrderStatusChanged'
  data: {
    order_id: string
    status: string
    previous_status: string
  }
  timestamp: string
}

export interface NotificationEvent {
  event: 'NewNotification'
  data: {
    id: string
    title: string
    message: string
    type: 'info' | 'success' | 'warning' | 'error'
    action_url?: string
  }
  timestamp: string
}

export interface ReportReadyEvent {
  event: 'ReportReady'
  data: {
    report_id: string
    report_type: string
    download_url: string
  }
  timestamp: string
}

export interface SystemMessageEvent {
  message: string
  level: 'info' | 'warning' | 'error'
  timestamp: string
}

export interface CalendarEventCreatedEvent {
  event: 'CalendarEventCreated'
  data: {
    event_id: string
    title: string
    event_type: string
    date: string
    start_time?: string
    end_time?: string
  }
  timestamp: string
}

export interface CalendarEventUpdatedEvent {
  event: 'CalendarEventUpdated'
  data: {
    event_id: string
    title: string
    event_type: string
    date: string
    start_time?: string
    end_time?: string
    changes?: Record<string, unknown>
  }
  timestamp: string
}

export interface ConversationUpdatedEvent {
  event: 'ConversationUpdated'
  data: {
    conversation_id: string
    provider_name?: string
    last_message?: string
  }
  timestamp: string
}

export interface ConversationSummaryUpdatedEvent {
  event: 'ConversationSummaryUpdated'
  data: {
    conversation_id: string
    summary: string
  }
  timestamp: string
}

/** Client events to server */
export interface ClientEvents {
  'subscribe:restaurant': { restaurantId: string }
  'unsubscribe:restaurant': { restaurantId: string }
  'ping': void
}

/** Connection configuration */
export interface WebSocketConfig {
  url: string
  autoConnect: boolean
  reconnection: boolean
  reconnectionAttempts: number
  reconnectionDelay: number
  reconnectionDelayMax: number
  timeout: number
  heartbeatInterval: number
}

/** Event handler type */
type EventHandler<T> = (data: T) => void

// =============================================================================
// DEFAULT CONFIGURATION
// =============================================================================

const DEFAULT_CONFIG: WebSocketConfig = {
  url: import.meta.env.VITE_WS_URL || 'ws://localhost:4000',
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: 10,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 30000,
  timeout: 20000,
  heartbeatInterval: 30000,
}

// =============================================================================
// WEBSOCKET CONTEXT
// =============================================================================

interface WebSocketContextType {
  /** Socket instance */
  socket: Socket | null
  
  /** Current connection state */
  connectionState: ConnectionState
  
  /** Whether connected and ready */
  isConnected: boolean
  
  /** Current reconnection attempt */
  reconnectAttempt: number
  
  /** Last error message */
  lastError: string | null
  
  /** Subscribe to a restaurant's events */
  subscribeToRestaurant: (restaurantId: string) => void
  
  /** Unsubscribe from a restaurant */
  unsubscribeFromRestaurant: (restaurantId: string) => void
  
  /** Add event listener */
  on: <K extends keyof ServerEvents>(event: K, handler: EventHandler<ServerEvents[K]>) => () => void
  
  /** Emit event to server */
  emit: <K extends keyof ClientEvents>(event: K, data: ClientEvents[K]) => void
  
  /** Force reconnect */
  reconnect: () => void
  
  /** Connection statistics (read via getter to avoid re-renders on every heartbeat) */
  getStats: () => ConnectionStats
}

interface ConnectionStats {
  connectedAt: Date | null
  disconnectedAt: Date | null
  totalReconnects: number
  messagesReceived: number
  messagesSent: number
  latencyMs: number | null
}

const WebSocketContext = createContext<WebSocketContextType | null>(null)

// =============================================================================
// CUSTOM HOOK
// =============================================================================

export function useWebSocket(): WebSocketContextType {
  const context = useContext(WebSocketContext)
  
  if (!context) {
    throw new Error('useWebSocket must be used within a WebSocketProvider')
  }
  
  return context
}

/** Hook for specific event subscription */
export function useWebSocketEvent<K extends keyof ServerEvents>(
  event: K,
  handler: EventHandler<ServerEvents[K]>,
  deps: React.DependencyList = []
): void {
  const { on } = useWebSocket()
  
  useEffect(() => {
    const unsubscribe = on(event, handler)
    return unsubscribe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, ...deps])
}

/** Hook for connection state */
export function useConnectionState(): {
  state: ConnectionState
  isConnected: boolean
  isReconnecting: boolean
} {
  const { connectionState, isConnected } = useWebSocket()
  
  return {
    state: connectionState,
    isConnected,
    isReconnecting: connectionState === ConnectionState.RECONNECTING,
  }
}

// =============================================================================
// PROVIDER COMPONENT
// =============================================================================

interface WebSocketProviderProps {
  children: ReactNode
  config?: Partial<WebSocketConfig>
  userId?: string
  restaurantId?: string
}

export function WebSocketProvider({
  children,
  config: userConfig,
  userId,
  restaurantId,
}: WebSocketProviderProps): JSX.Element {
  const { user, activeRestaurantId } = useAuth()
  const config = useMemo(
    () => ({ ...DEFAULT_CONFIG, ...userConfig }),
    [userConfig]
  )
  const resolvedUserId = userId || user?.userId
  const resolvedRestaurantId = restaurantId || activeRestaurantId
  // ADR 0225: a password change closes this session's socket (it was opened
  // with a token the change ended) and hands the session a new pair. Re-render
  // on that renewal, so `authToken` below is re-read and the connection effect
  // opens a socket with the new token.
  const [, setSessionRenewals] = useState(0)
  useEffect(
    () => onSessionRenewed(() => setSessionRenewals((n) => n + 1)),
    [],
  )
  const authToken = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null
  
  const queryClient = useQueryClient()
  
  // State
  const [socket, setSocket] = useState<Socket | null>(null)
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    ConnectionState.DISCONNECTED
  )
  const [reconnectAttempt, setReconnectAttempt] = useState(0)
  const [lastError, setLastError] = useState<string | null>(null)
  const statsRef = useRef<ConnectionStats>({
    connectedAt: null,
    disconnectedAt: null,
    totalReconnects: 0,
    messagesReceived: 0,
    messagesSent: 0,
    latencyMs: null,
  })
  const updateStats = useCallback((updater: (prev: ConnectionStats) => ConnectionStats) => {
    statsRef.current = updater(statsRef.current)
  }, [])
  const getStats = useCallback(() => statsRef.current, [])
  
  // Refs
  const heartbeatIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const messageQueueRef = useRef<Array<{ event: string; data: any }>>([])
  const subscriptionsRef = useRef<Set<string>>(new Set())
  
  // =========================================================================
  // CONNECTION MANAGEMENT
  // =========================================================================
  
  useEffect(() => {
    console.log('🔌 Initializing WebSocket connection...')
    
    // No house, no socket: the house's room is what a socket is for, and a
    // session in no house (a first sign-in, before the first house exists) has
    // nothing to listen to. Opening one anyway was refused at the gateway and
    // re-opened on every reload (r65 F2). It opens when a house does.
    if (!authToken || !resolvedUserId || !resolvedRestaurantId) {
      setConnectionState(ConnectionState.DISCONNECTED)
      return
    }

    // The socket client (about 90 KB of source) is fetched only here, once a
    // signed-in person in a house needs a socket; a signed-out visit, the
    // landing and /register never download it.
    const open = (io: typeof import('socket.io-client').io) => {
    const newSocket = io(`${config.url}/ws`, {
      auth: { token: authToken },
      transports: ['websocket', 'polling'],
      reconnection: config.reconnection,
      reconnectionAttempts: config.reconnectionAttempts,
      reconnectionDelay: config.reconnectionDelay,
      reconnectionDelayMax: config.reconnectionDelayMax,
      timeout: config.timeout,
      autoConnect: config.autoConnect,
    })
    
    // Connection events
    newSocket.on('connect', () => {
      console.log('✅ WebSocket connected')
      setConnectionState(ConnectionState.CONNECTED)
      setReconnectAttempt(0)
      setLastError(null)
      updateStats(prev => ({
        ...prev,
        connectedAt: new Date(),
        disconnectedAt: null,
      }))
      
      // Start heartbeat
      startHeartbeat(newSocket)
      
      // Flush message queue
      flushMessageQueue(newSocket)
      
      // Resubscribe to restaurants
      subscriptionsRef.current.forEach(restaurantId => {
        newSocket.emit('subscribe:restaurant', { restaurantId })
      })
    })
    
    newSocket.on('disconnect', (reason) => {
      console.log(`❌ WebSocket disconnected: ${reason}`)
      setConnectionState(ConnectionState.DISCONNECTED)
      updateStats(prev => ({
        ...prev,
        disconnectedAt: new Date(),
      }))
      stopHeartbeat()
    })
    
    newSocket.on('connect_error', (error) => {
      console.error('🔴 Connection error:', error.message)
      setConnectionState(ConnectionState.ERROR)
      setLastError(error.message)
    })
    
    newSocket.io.on('reconnect_attempt', (attempt) => {
      console.log(`🔄 Reconnection attempt ${attempt}/${config.reconnectionAttempts}`)
      setConnectionState(ConnectionState.RECONNECTING)
      setReconnectAttempt(attempt)
    })
    
    newSocket.io.on('reconnect', (attempt) => {
      console.log(`✅ Reconnected after ${attempt} attempts`)
      updateStats(prev => ({
        ...prev,
        totalReconnects: prev.totalReconnects + 1,
      }))
    })
    
    newSocket.io.on('reconnect_failed', () => {
      console.error('❌ Reconnection failed after max attempts')
      setConnectionState(ConnectionState.ERROR)
      setLastError('Connection failed after maximum retry attempts')
      
      toast.error('Connection Lost', {
        description: 'Unable to connect to server. Please refresh the page.',
        duration: Infinity,
        action: {
          label: 'Retry',
          onClick: () => newSocket.connect(),
        },
      })
    })
    
    // Server events
    newSocket.on('connection:success', (data) => {
      console.log('🎉 Connection confirmed:', data)
    })
    
    newSocket.on('heartbeat', (data) => {
      const latency = Date.now() - new Date(data.timestamp).getTime()
      updateStats(prev => ({ ...prev, latencyMs: latency }))
    })
    
    // Business events with React Query cache invalidation
    newSocket.on('stock:updated', (data: StockUpdatedEvent) => {
      console.log('📦 Stock updated:', data)
      incrementMessagesReceived()
      
      // Proportionate invalidation — see `isQueryAffectedByStockUpdate`. The
      // whole `['wines']` tree is deliberately gone: it is the master library,
      // which has no stock column, so refetching it under a reader bought
      // nothing. The inventory list/summary/low-stock queries DO change on a
      // stock event and are still invalidated (scoped to the event's own
      // restaurant) — they are one query holding every row, so there is no
      // per-row key to invalidate instead.
      //
      // NOT patched into the cache from the payload, on purpose: `stock_after`
      // is unreliable. `stock.state.changed` — the inventory engine's own
      // publish — sends `stock_live`, and the bridge reads `stock_after ??
      // current_stock ?? 0` (common/orchestrator/rabbitmq-bridge.service.ts),
      // so the wire value is 0 for that producer. A `setQueryData` patch would
      // write "0 bottles" into the row the manager is reading, and would leave
      // the row's derived fields (wac, daysOfCover, reorderSuggested,
      // locations) describing the old quantity.
      queryClient.invalidateQueries({
        predicate: (query) => isQueryAffectedByStockUpdate(query.queryKey, data?.data),
      })
      // Kept, and measured: no `useQuery` in apps/web registers a key under
      // `['dashboard']` today, so this matches nothing and costs no refetch.
      // The dashboard's real refresh path is the CustomEvent below. Left in
      // place so a dashboard query added later is not silently missed.
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })

      // The narrowing above is only half of it. `useInventory` listens for this
      // CustomEvent (hooks/queries/useInventoryQueries.ts) and used to
      // blanket-invalidate the whole `['inventory']` tree on it, which undid
      // the predicate three lines up: everything refetched anyway. That
      // listener now runs `isQueryAffectedByStockUpdate` on `detail.new`, which
      // is why the payload is carried on the event rather than a bare ping.
      // Changing this detail shape changes what that consumer can narrow on —
      // useInventoryQueries.realtime.test.ts pins the pair together.
      window.dispatchEvent(new CustomEvent('inventory_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
    })

    newSocket.on('stock:low', (data: LowStockAlertEvent) => {
      console.log('🚨 Low stock alert:', data)
      incrementMessagesReceived()
      
      // Show toast notification
      const urgencyColors = {
        critical: 'error',
        high: 'warning',
        medium: 'warning',
        low: 'info',
      } as const
      
      toast[urgencyColors[data.data.urgency] || 'warning'](
        `Low Stock: ${data.data.wine_name}`,
        {
          description: `Only ${data.data.stock_after} bottles left (threshold: ${data.data.threshold})`,
          duration: data.data.urgency === 'critical' ? Infinity : 5000,
        }
      )
      
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.notifications.all,
        refetchType: 'active',
      })

      window.dispatchEvent(new CustomEvent('inventory_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
      window.dispatchEvent(new CustomEvent('notification_sent', {
        detail: { eventType: 'INSERT', new: data.data, source: 'websocket', kind: 'stock:low' },
      }))
    })

    newSocket.on('order:created', (data: OrderCreatedEvent) => {
      console.log('📋 Order created:', data)
      incrementMessagesReceived()
      
      toast.success('Order Created', {
        description: `${data.data.quantity}x ${data.data.wine_name} from ${data.data.provider_name}`,
      })
      
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all })
      
      window.dispatchEvent(new CustomEvent('order_change', {
        detail: { eventType: 'INSERT', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
    })
    
    newSocket.on('order:status_changed', (data: OrderStatusChangedEvent) => {
      console.log('📋 Order status changed:', data)
      incrementMessagesReceived()
      
      toast.info('Order Updated', {
        description: `Order status: ${data.data.previous_status} → ${data.data.status}`,
      })
      
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all })
      
      window.dispatchEvent(new CustomEvent('order_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
    })
    
    newSocket.on('notification:new', (raw: NotificationEvent | Record<string, unknown>) => {
      console.log('🔔 New notification:', raw)
      incrementMessagesReceived()

      // Server emits two shapes historically:
      //   A) { event, data: { id, title, message, type, action_url }, timestamp }
      //   B) flat { type, title, message|body, action_url, data: metadata }
      const nested =
        raw && typeof raw === 'object' && 'data' in raw && (raw as NotificationEvent).data &&
        typeof (raw as NotificationEvent).data === 'object' &&
        'title' in ((raw as NotificationEvent).data as object)
          ? (raw as NotificationEvent).data
          : null
      const flat = !nested && raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
      const title = String(nested?.title ?? flat?.title ?? 'New notification')
      const message = String(
        nested?.message ?? flat?.message ?? flat?.body ?? '',
      )
      const actionUrl = (nested?.action_url ?? flat?.action_url ?? flat?.actionUrl) as
        | string
        | undefined
      const kind = String(nested?.type ?? flat?.type ?? 'info')

      const toastFn =
        kind === 'error' || kind === 'critical'
          ? toast.error
          : kind === 'success'
            ? toast.success
            : kind === 'warning' || kind === 'high' || kind === 'inventory_low_stock'
              ? toast.warning
              : toast.info

      toastFn(title, {
        description: message || undefined,
        action: actionUrl
          ? {
              label: 'View',
              onClick: () => {
                window.location.href = actionUrl
              },
            }
          : undefined,
      })

      // Force active queries to refetch even when staleTime hasn't elapsed
      void queryClient.invalidateQueries({
        queryKey: queryKeys.notifications.all,
        refetchType: 'active',
      })

      window.dispatchEvent(
        new CustomEvent('notification_sent', {
          detail: {
            eventType: 'INSERT',
            new: nested ?? {
              title,
              message,
              type: kind,
              action_url: actionUrl,
              ...(flat ?? {}),
            },
            source: 'websocket',
          },
        }),
      )
    })
    
    // AI Conversation Approval (80% Push + 20% OneTap)
    newSocket.on('ai:conversation_approval', (data: any) => {
      console.log('🤖 AI conversation needs approval:', data)
      incrementMessagesReceived()
      
      // Browser Push Notification (PRIMARY: 80%)
      if ('Notification' in window && Notification.permission === 'granted') {
        const notification = new Notification('🤖 AI Needs Approval', {
          body: `${data.provider_name}: ${data.ai_message.slice(0, 60)}...`,
          icon: '/wine-icon.png',
          badge: '/badge.png',
          tag: data.conversation_id,
          requireInteraction: true,
        })
        
        notification.onclick = () => {
          window.location.href = `/conversations/${data.conversation_id}`
        }
      }
      
      // Also show in-app toast with action
      toast.info('🤖 AI Needs Your Approval', {
        description: `Message to ${data.provider_name} about ${data.wine_name}`,
        duration: 10000,
        action: {
          label: 'Review',
          onClick: () => {
            // This will trigger OneTapActionCenter (SECONDARY: 20%)
            queryClient.invalidateQueries({ queryKey: ['onetap-actions'] })
            window.location.href = '/dashboard'
          },
        },
      })
      
      // Invalidate queries to update UI
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      queryClient.invalidateQueries({ queryKey: ['pending-approvals'] })
      queryClient.invalidateQueries({ queryKey: ['onetap-actions'] })
    })
    
    // AI Conversation Resumed (confirmation after approval)
    newSocket.on('ai:conversation_resumed', (data: any) => {
      console.log('✅ AI conversation resumed:', data)
      incrementMessagesReceived()
      
      toast.success('Message Sent', {
        description: `AI message to ${data.provider_name} was sent successfully`,
      })
      
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      queryClient.invalidateQueries({ queryKey: ['pending-approvals'] })
    })
    
    newSocket.on('report:ready', (data: ReportReadyEvent) => {
      console.log('📊 Report ready:', data)
      incrementMessagesReceived()
      
      toast.success('Report Ready', {
        description: `Your ${data.data.report_type} report is ready`,
        action: {
          label: 'Download',
          onClick: () => window.open(data.data.download_url, '_blank'),
        },
      })
      
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all })
      
      window.dispatchEvent(new CustomEvent('report_event', {
        detail: { eventType: 'INSERT', new: data.data, source: 'websocket' },
      }))
    })
    
    // Calendar events
    newSocket.on('calendar:event_created', (data: CalendarEventCreatedEvent) => {
      console.log('📅 Calendar event created:', data)
      incrementMessagesReceived()
      
      toast.success('Calendar Event Created', {
        description: data.data.title,
      })
      
      queryClient.invalidateQueries({ queryKey: queryKeys.calendar.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      
      window.dispatchEvent(new CustomEvent('calendar_event_change', {
        detail: { eventType: 'INSERT', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
    })
    
    newSocket.on('calendar:event_updated', (data: CalendarEventUpdatedEvent) => {
      console.log('📅 Calendar event updated:', data)
      incrementMessagesReceived()
      
      queryClient.invalidateQueries({ queryKey: queryKeys.calendar.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      
      window.dispatchEvent(new CustomEvent('calendar_event_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket' },
      }))
      window.dispatchEvent(new CustomEvent('ws:dashboard-invalidate'))
    })
    
    // Conversation events
    newSocket.on('conversation:updated', (data: ConversationUpdatedEvent) => {
      console.log('💬 Conversation updated:', data)
      incrementMessagesReceived()
      
      queryClient.invalidateQueries({ queryKey: queryKeys.sommelier.all })
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      queryClient.invalidateQueries({ queryKey: ['pending-approvals'] })
      
      window.dispatchEvent(new CustomEvent('conversation_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket' },
      }))
    })
    
    newSocket.on('conversation:summary_updated', (data: ConversationSummaryUpdatedEvent) => {
      console.log('💬 Conversation summary updated:', data)
      incrementMessagesReceived()
      
      queryClient.invalidateQueries({ queryKey: queryKeys.sommelier.all })
      queryClient.invalidateQueries({ queryKey: ['conversations'] })
      
      window.dispatchEvent(new CustomEvent('conversation_change', {
        detail: { eventType: 'UPDATE', new: data.data, source: 'websocket', type: 'summary' },
      }))
    })
    
    newSocket.on('system:message', (data: SystemMessageEvent) => {
      console.log('⚙️ System message:', data)
      incrementMessagesReceived()
      
      const toastFn = data.level === 'error' ? toast.error
        : data.level === 'warning' ? toast.warning
        : toast.info
      
      toastFn('System Message', {
        description: data.message,
        duration: data.level === 'error' ? Infinity : 5000,
      })
    })
    
    setSocket(newSocket)
    
    // Auto-subscribe to restaurant if provided
    if (resolvedRestaurantId && config.autoConnect) {
      subscriptionsRef.current.add(resolvedRestaurantId)
    }
    
    return () => {
      console.log('🔌 Cleaning up WebSocket connection...')
      stopHeartbeat()
      newSocket.removeAllListeners()
      newSocket.close()
    }
    }

    let cancelled = false
    let close: (() => void) | undefined
    import('socket.io-client').then(
      ({ io }) => {
        if (!cancelled) close = open(io)
      },
      (err: unknown) => {
        // No socket client, no live updates; never an unhandled rejection.
        // Pages still read over HTTP. A new token, person or house runs this
        // effect again, and that run fetches the client again.
        const error = err instanceof Error ? err : new Error(String(err))
        errorTracking.captureException(error, { type: 'socket_client_unavailable' })
        if (cancelled) return
        setConnectionState(ConnectionState.ERROR)
        setLastError(`The live connection could not load: ${error.message}`)
      },
    )
    return () => {
      cancelled = true
      close?.()
    }
  }, [config.url, resolvedUserId, authToken, resolvedRestaurantId, queryClient])

  
  // =========================================================================
  // HELPERS
  // =========================================================================
  
  const incrementMessagesReceived = useCallback(() => {
    updateStats(prev => ({ ...prev, messagesReceived: prev.messagesReceived + 1 }))
  }, [updateStats])
  
  const incrementMessagesSent = useCallback(() => {
    updateStats(prev => ({ ...prev, messagesSent: prev.messagesSent + 1 }))
  }, [updateStats])
  
  const startHeartbeat = useCallback((sock: Socket) => {
    stopHeartbeat()
    heartbeatIntervalRef.current = setInterval(() => {
      sock.emit('ping')
    }, config.heartbeatInterval)
  }, [config.heartbeatInterval])
  
  const stopHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current)
      heartbeatIntervalRef.current = null
    }
  }, [])
  
  const flushMessageQueue = useCallback((sock: Socket) => {
    while (messageQueueRef.current.length > 0) {
      const { event, data } = messageQueueRef.current.shift()!
      sock.emit(event, data)
      incrementMessagesSent()
    }
  }, [incrementMessagesSent])
  
  // =========================================================================
  // PUBLIC API
  // =========================================================================
  
  const subscribeToRestaurant = useCallback((restaurantId: string) => {
    subscriptionsRef.current.add(restaurantId)
    
    if (socket?.connected) {
      socket.emit('subscribe:restaurant', { restaurantId })
      incrementMessagesSent()
      console.log(`📡 Subscribed to restaurant: ${restaurantId}`)
    }
  }, [socket, incrementMessagesSent])
  
  const unsubscribeFromRestaurant = useCallback((restaurantId: string) => {
    subscriptionsRef.current.delete(restaurantId)
    
    if (socket?.connected) {
      socket.emit('unsubscribe:restaurant', { restaurantId })
      incrementMessagesSent()
      console.log(`📡 Unsubscribed from restaurant: ${restaurantId}`)
    }
  }, [socket, incrementMessagesSent])

  const subscribeRef = useRef(subscribeToRestaurant)
  subscribeRef.current = subscribeToRestaurant
  const unsubscribeRef = useRef(unsubscribeFromRestaurant)
  unsubscribeRef.current = unsubscribeFromRestaurant

  useEffect(() => {
    if (!resolvedRestaurantId) {
      // No active house: forget every remembered subscription outright, not
      // just skip adding a new one. `connect` below resubscribes to whatever
      // is still in this ref, so leaving an old id in it would let a
      // reconnect rejoin a house that just ended.
      subscriptionsRef.current.clear()
      return
    }
    subscribeRef.current(resolvedRestaurantId)
    return () => {
      unsubscribeRef.current(resolvedRestaurantId)
      // Clear the whole set, not only this one id, on every transition away
      // from the active house (a switch or an end) — ADR 0164's websocket
      // sibling. A reconnect that lands between this cleanup and the next
      // subscribe must never find a stale house still waiting to be rejoined.
      subscriptionsRef.current.clear()
    }
  }, [resolvedRestaurantId])
  
  const on = useCallback(<K extends keyof ServerEvents>(
    event: K,
    handler: EventHandler<ServerEvents[K]>
  ): (() => void) => {
    if (!socket) return () => {}
    
    socket.on(event as string, handler as any)
    
    return () => {
      socket.off(event as string, handler as any)
    }
  }, [socket])
  
  const emit = useCallback(<K extends keyof ClientEvents>(
    event: K,
    data: ClientEvents[K]
  ): void => {
    if (socket?.connected) {
      socket.emit(event, data)
      incrementMessagesSent()
    } else {
      // Queue message for later
      messageQueueRef.current.push({ event, data })
      console.log(`📭 Message queued (offline): ${event}`)
    }
  }, [socket, incrementMessagesSent])
  
  const reconnect = useCallback(() => {
    if (socket) {
      socket.connect()
    }
  }, [socket])
  
  // =========================================================================
  // CONTEXT VALUE
  // =========================================================================
  
  const contextValue = useMemo<WebSocketContextType>(
    () => ({
      socket,
      connectionState,
      isConnected: connectionState === ConnectionState.CONNECTED,
      reconnectAttempt,
      lastError,
      subscribeToRestaurant,
      unsubscribeFromRestaurant,
      on,
      emit,
      reconnect,
      getStats,
    }),
    [
      socket,
      connectionState,
      reconnectAttempt,
      lastError,
      subscribeToRestaurant,
      unsubscribeFromRestaurant,
      on,
      emit,
      reconnect,
      getStats,
    ]
  )
  
  return (
    <WebSocketContext.Provider value={contextValue}>
      {children}
    </WebSocketContext.Provider>
  )
}

// =============================================================================
// EXPORTS
// =============================================================================

export {
  WebSocketContext,
  ConnectionState,
  type ConnectionStats,
}
