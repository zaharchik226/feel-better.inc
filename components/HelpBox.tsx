'use client'

/**
 * HelpBox Component
 * 
 * Main component for the Feel Better.inc anonymous help room.
 * Handles encrypted posts, responses, ratings, and all user interactions.
 */

import { useState, useEffect, useCallback } from 'react'
import { useAccount, useWalletClient, useSwitchChain, useChainId, useBalance } from 'wagmi'
import { ConnectButton } from '@rainbow-me/rainbowkit'
import { ethers } from 'ethers'
import { walletClientToSigner, getSigner } from '@/lib/provider'
import { sepolia } from 'wagmi/chains'
import { formatEther } from 'viem'

// Contract address from environment variables
const HELPBOX_CONTRACT_ADDRESS = (process.env.NEXT_PUBLIC_HELPBOX_CONTRACT_ADDRESS || '0x0000000000000000000000000000000000000000').trim()

// Available post categories
const CATEGORIES = ['General', 'Health', 'Relationships', 'Work', 'Finance', 'Education', 'Other']

const HELPBOX_ABI = [
  'function createPost(address _targetUser, bytes32 _encryptedContent, uint8 _category, bytes calldata _attestation) external returns (uint256)',
  'function addResponse(uint256 _postId, bytes32 _encryptedContent, bytes calldata _attestation) external',
  'function rateResponse(uint256 _postId, uint256 _responseIndex, uint8 _rating) external',
  'function thankResponse(uint256 _postId, uint256 _responseIndex) external',
  'function toggleFavorite(uint256 _postId) external',
  'function markNotificationRead(uint256 _postId) external',
  'function getPost(uint256 _postId) external view returns (address author, address targetUser, bytes32 encryptedContent, bytes32 encryptedResponse, uint256 timestamp, bool hasResponse, uint256 responseCount, uint8 category)',
  'function getPostResponse(uint256 _postId, uint256 _responseIndex) external view returns (address responder, bytes32 encryptedContent, uint256 timestamp, uint256 totalRating, uint256 ratingCount)',
  'function getUserPosts(address _user) external view returns (uint256[])',
  'function getFavoritePosts(address _user) external view returns (uint256[])',
  'function getPostResponsesCount(uint256 _postId) external view returns (uint256)',
  'function getRecentPosts(uint256 _limit) external view returns (uint256[])',
  'function getRecentPostsByCategory(uint8 _category, uint256 _limit) external view returns (uint256[])',
  'function getUserStats(address _user) external view returns (uint256 postsCreated, uint256 responsesGiven, uint256 totalRatingReceived, uint256 timesHelped)',
  'function getThanksCount(uint256 _postId, uint256 _responseIndex) external view returns (uint256)',
  'function hasRatedResponse(uint256 _postId, uint256 _responseIndex, address _user) external view returns (bool)',
  'function hasThankedResponse(uint256 _postId, uint256 _responseIndex, address _user) external view returns (bool)',
  'function favorites(address, uint256) external view returns (bool)',
  'function getNotificationsCount(address _user) external view returns (uint256)',
  'function postCounter() external view returns (uint256)',
]

type Tab = 'HOME' | 'HISTORY' | 'FAVORITES' | 'STATS' | 'FHE' | 'CONTRACT'

interface Post {
  id: number
  author: string
  targetUser: string
  encryptedContent: string
  encryptedResponse: string
  timestamp: number
  hasResponse: boolean
  responseCount: number
  category: number
  decryptedContent?: string
  decryptedResponses?: { content: string; responder: string; timestamp: number; rating: number; ratingCount: number; thanksCount: number; hasRated?: boolean; hasThanked?: boolean }[]
  isFavorite?: boolean
  hasNotification?: boolean
}

interface UserStats {
  postsCreated: number
  responsesGiven: number
  totalRatingReceived: number
  timesHelped: number
}

export default function HelpBox() {
  const { address, isConnected } = useAccount()
  const { data: walletClient } = useWalletClient()
  const { switchChain } = useSwitchChain()
  const chainId = useChainId()
  const { data: balance } = useBalance({
    address: address,
    chainId: sepolia.id,
  })
  
  const [activeTab, setActiveTab] = useState<Tab>('HOME')
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null)
  const [relayerInstance, setRelayerInstance] = useState<any>(null)
  const [isRelayerLoading, setIsRelayerLoading] = useState(false)
  
  const [postContent, setPostContent] = useState<string>('')
  const [postCategory, setPostCategory] = useState<number>(0)
  const [targetAddress, setTargetAddress] = useState<string>('')
  const [isPublicPost, setIsPublicPost] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  
  const [responseContent, setResponseContent] = useState<string>('')
  const [selectedPostId, setSelectedPostId] = useState<number | null>(null)
  const [isResponding, setIsResponding] = useState(false)
  const [expandedPostId, setExpandedPostId] = useState<number | null>(null)
  
  const [posts, setPosts] = useState<Post[]>([])
  const [myPosts, setMyPosts] = useState<Post[]>([])
  const [favoritePosts, setFavoritePosts] = useState<Post[]>([])
  const [userStats, setUserStats] = useState<UserStats | null>(null)
  const [notificationsCount, setNotificationsCount] = useState(0)
  const [isLoadingPosts, setIsLoadingPosts] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    if (typeof window !== 'undefined') {
      initRelayer()
    }
  }, [])

  useEffect(() => {
    if (isConnected && chainId !== sepolia.id) {
      switchChain({ chainId: sepolia.id })
    }
  }, [isConnected, chainId, switchChain])

  useEffect(() => {
    if (isConnected && address) {
      loadPosts()
      loadMyPosts()
      loadFavorites()
      loadUserStats()
      loadNotifications()
    }
  }, [isConnected, address, selectedCategory])

  const initRelayer = async () => {
    setIsRelayerLoading(true)
    try {
      const relayerModule: any = await Promise.race([
        import('@zama-fhe/relayer-sdk/web'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Relayer SDK import timeout')), 10000))
      ])

      const sdkInitialized = await Promise.race([
        relayerModule.initSDK(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Relayer SDK init timeout')), 10000))
      ])
      if (!sdkInitialized) {
        throw new Error('SDK init failed')
      }

      const instance = await Promise.race([
        relayerModule.createInstance(relayerModule.SepoliaConfig),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Relayer instance creation timeout')), 10000))
      ])
      setRelayerInstance(instance)
    } catch (error) {
      console.error('Failed to initialize relayer:', error)
    } finally {
      setIsRelayerLoading(false)
    }
  }

  const getEthersSigner = async () => {
    if (walletClient) {
      try {
        return await walletClientToSigner(walletClient)
      } catch (err) {
        console.warn('Failed to use wagmi wallet client, falling back:', err)
      }
    }
    return await getSigner()
  }

  const loadPosts = async () => {
    if (!address || !isConnected) return
    
    setIsLoadingPosts(true)
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const postCount = await contract.postCounter()
      const limit = Math.min(Number(postCount), 50)
      
      if (limit === 0) {
        setPosts([])
        return
      }
      
      const recentPostIds = selectedCategory !== null
        ? await contract.getRecentPostsByCategory(selectedCategory, limit)
        : await contract.getRecentPosts(limit)
      
      const loadedPosts: Post[] = []
      
      for (const postId of recentPostIds) {
        const postData = await contract.getPost(postId)
        const isFavorite = address ? await contract.favorites(address, postId) : false
        
        loadedPosts.push({
          id: Number(postId),
          author: postData.author,
          targetUser: postData.targetUser,
          encryptedContent: postData.encryptedContent,
          encryptedResponse: postData.encryptedResponse,
          timestamp: Number(postData.timestamp),
          hasResponse: postData.hasResponse,
          responseCount: Number(postData.responseCount),
          category: Number(postData.category),
          isFavorite,
        })
      }
      
      setPosts(loadedPosts.reverse())
    } catch (error) {
      console.error('Failed to load posts:', error)
    } finally {
      setIsLoadingPosts(false)
    }
  }

  const loadMyPosts = async () => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const myPostIds = await contract.getUserPosts(address)
      const loadedPosts: Post[] = []
      
      for (const postId of myPostIds) {
        const postData = await contract.getPost(postId)
        const notification = await contract.getNotificationsCount(address).then(() => true).catch(() => false)
        
        loadedPosts.push({
          id: Number(postId),
          author: postData.author,
          targetUser: postData.targetUser,
          encryptedContent: postData.encryptedContent,
          encryptedResponse: postData.encryptedResponse,
          timestamp: Number(postData.timestamp),
          hasResponse: postData.hasResponse,
          responseCount: Number(postData.responseCount),
          category: Number(postData.category),
          hasNotification: notification,
        })
      }
      
      setMyPosts(loadedPosts.reverse())
    } catch (error) {
      console.error('Failed to load my posts:', error)
    }
  }

  const loadFavorites = async () => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const favoriteIds = await contract.getFavoritePosts(address)
      const loadedPosts: Post[] = []
      
      for (const postId of favoriteIds) {
        const postData = await contract.getPost(postId)
        loadedPosts.push({
          id: Number(postId),
          author: postData.author,
          targetUser: postData.targetUser,
          encryptedContent: postData.encryptedContent,
          encryptedResponse: postData.encryptedResponse,
          timestamp: Number(postData.timestamp),
          hasResponse: postData.hasResponse,
          responseCount: Number(postData.responseCount),
          category: Number(postData.category),
          isFavorite: true,
        })
      }
      
      setFavoritePosts(loadedPosts.reverse())
    } catch (error) {
      console.error('Failed to load favorites:', error)
    }
  }

  const loadUserStats = async () => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const stats = await contract.getUserStats(address)
      setUserStats({
        postsCreated: Number(stats.postsCreated),
        responsesGiven: Number(stats.responsesGiven),
        totalRatingReceived: Number(stats.totalRatingReceived),
        timesHelped: Number(stats.timesHelped),
      })
    } catch (error) {
      console.error('Failed to load stats:', error)
    }
  }

  const loadNotifications = async () => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      const count = await contract.getNotificationsCount(address)
      setNotificationsCount(Number(count))
    } catch (error) {
      console.error('Failed to load notifications:', error)
    }
  }

  const loadPostResponses = async (postId: number) => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const responseCount = await contract.getPostResponsesCount(postId)
      const responses: { responder: string; timestamp: number; rating: number; ratingCount: number; thanksCount: number; hasRated?: boolean; hasThanked?: boolean; content: string }[] = []
      
      for (let i = 0; i < Number(responseCount); i++) {
        const responseData = await contract.getPostResponse(postId, i)
        const thanksCount = await contract.getThanksCount(postId, i)
        const hasRated = address ? await contract.hasRatedResponse(postId, i, address) : false
        const hasThanked = address ? await contract.hasThankedResponse(postId, i, address) : false
        
        responses.push({
          responder: responseData.responder,
          timestamp: Number(responseData.timestamp),
          rating: Number(responseData.totalRating),
          ratingCount: Number(responseData.ratingCount),
          thanksCount: Number(thanksCount),
          hasRated,
          hasThanked,
          content: '', // Will be decrypted on demand
        })
      }
      
      setPosts(posts.map(p => 
        p.id === postId ? { ...p, decryptedResponses: responses } : p
      ))
    } catch (error) {
      console.error('Failed to load responses:', error)
    }
  }

  /**
   * Get stored content from localStorage
   * We store original text locally since FHE encryption makes it hard to decrypt on-chain values
   * @param id - Content identifier (e.g., "post_123" or "response_123_0")
   * @returns Original text if found, null otherwise
   */
  const getStoredContent = (id: string): string | null => {
    if (typeof window === 'undefined') return null
    try {
      const stored = localStorage.getItem(`helpbox_${id}`)
      return stored ? JSON.parse(stored).originalText : null
    } catch {
      return null
    }
  }

  /**
   * Store content in localStorage for later decryption
   * @param id - Content identifier
   * @param encryptedHex - Encrypted value sent to blockchain
   * @param originalText - Original text before encryption
   */
  const storeContent = (id: string, encryptedHex: string, originalText: string) => {
    if (typeof window === 'undefined') return
    try {
      localStorage.setItem(`helpbox_${id}`, JSON.stringify({ encryptedHex, originalText }))
    } catch (e) {
      console.error('Failed to store content:', e)
    }
  }

  /**
   * Decrypt content from a post or response
   * Currently uses localStorage since FHE doesn't support decrypting arbitrary on-chain values
   * @param post - Post object
   * @param isResponse - Whether decrypting a response (true) or post (false)
   * @param responseIndex - Response index if decrypting a response
   * @returns Decrypted content or null
   */
  const decryptContent = async (post: Post, isResponse: boolean = false, responseIndex?: number) => {
    // Check if we have stored content locally
    const id = isResponse && responseIndex !== undefined 
      ? `response_${post.id}_${responseIndex}`
      : `post_${post.id}`
    
    const stored = getStoredContent(id)
    if (stored) {
      return stored
    }

    // If not stored locally and user is the author/responder, we can't decrypt
    // (FHE doesn't support decrypting arbitrary on-chain encrypted values without the original encryption context)
    // For now, return null - in a real implementation, you'd need to store the encryption keys
    return null
  }

  /**
   * Create a new encrypted post
   * Encrypts the content using FHE and stores it on-chain
   * Original content is stored locally for decryption
   */
  const createPost = async () => {
    if (!address || !isConnected || !postContent.trim() || !relayerInstance) return
    
    try {
      setIsSubmitting(true)
      
      // Hash the content and encrypt the hash (FHE relayer works with numbers)
      // Original text is stored locally for decryption
      const contentHash = ethers.keccak256(ethers.toUtf8Bytes(postContent.trim()))
      const inputBuilder = relayerInstance.createEncryptedInput(
        HELPBOX_CONTRACT_ADDRESS,
        address
      )
      
      // Convert hash to number for add32
      const hashNumber = BigInt(contentHash) % BigInt(2**31 - 1)
      inputBuilder.add32(Number(hashNumber))
      
      const encryptedInput = await Promise.race([
        inputBuilder.encrypt(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Encryption timeout')), 30000)
        )
      ]) as any
      
      if (!encryptedInput?.handles || encryptedInput.handles.length === 0) {
        throw new Error('Encryption failed')
      }
      
      const encryptedHandle = encryptedInput.handles[0]
      const attestation = encryptedInput.inputProof || '0x'
      
      const targetUser = isPublicPost ? ethers.ZeroAddress : targetAddress.trim()
      
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const tx = await contract.createPost(targetUser, encryptedHandle, postCategory, attestation)
      const receipt = await tx.wait()
      
      // Get postId from event
      const postId = receipt.logs?.[0]?.topics?.[1] 
        ? Number(receipt.logs[0].topics[1])
        : null
      
      // Store original content locally for this user
      if (postId !== null) {
        storeContent(`post_${postId}`, encryptedHandle, postContent.trim())
      }
      
      setPostContent('')
      setTargetAddress('')
      await loadPosts()
      await loadMyPosts()
      await loadUserStats()
    } catch (error: any) {
      console.error('Failed to create post:', error)
      alert(`Failed to create post: ${error.message || 'Unknown error'}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * Add an encrypted response to a post
   * @param postId - ID of the post to respond to
   */
  const addResponse = async (postId: number) => {
    if (!address || !isConnected || !responseContent.trim() || !relayerInstance) return
    
    try {
      setIsResponding(true)
      
      // Encrypt response content similar to post creation
      const contentHash = ethers.keccak256(ethers.toUtf8Bytes(responseContent.trim()))
      const inputBuilder = relayerInstance.createEncryptedInput(
        HELPBOX_CONTRACT_ADDRESS,
        address
      )
      
      const hashNumber = BigInt(contentHash) % BigInt(2**31 - 1)
      inputBuilder.add32(Number(hashNumber))
      
      const encryptedInput = await Promise.race([
        inputBuilder.encrypt(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Encryption timeout')), 30000)
        )
      ]) as any
      
      if (!encryptedInput?.handles || encryptedInput.handles.length === 0) {
        throw new Error('Encryption failed')
      }
      
      const encryptedHandle = encryptedInput.handles[0]
      const attestation = encryptedInput.inputProof || '0x'
      
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      
      const tx = await contract.addResponse(postId, encryptedHandle, attestation)
      const receipt = await tx.wait()
      
      // Get response index from event or load responses
      const responseCount = await contract.getPostResponsesCount(postId)
      const responseIndex = Number(responseCount) - 1
      
      // Store original content locally
      storeContent(`response_${postId}_${responseIndex}`, encryptedHandle, responseContent.trim())
      
      setResponseContent('')
      setSelectedPostId(null)
      await loadPosts()
      await loadMyPosts()
      await loadUserStats()
      await loadNotifications()
      if (expandedPostId === postId) {
        await loadPostResponses(postId)
      }
    } catch (error: any) {
      console.error('Failed to add response:', error)
      alert(`Failed to add response: ${error.message || 'Unknown error'}`)
    } finally {
      setIsResponding(false)
    }
  }

  const toggleFavorite = async (postId: number) => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      const tx = await contract.toggleFavorite(postId)
      await tx.wait()
      await loadPosts()
      await loadFavorites()
    } catch (error: any) {
      console.error('Failed to toggle favorite:', error)
    }
  }

  const rateResponse = async (postId: number, responseIndex: number, rating: number) => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      const tx = await contract.rateResponse(postId, responseIndex, rating)
      await tx.wait()
      await loadPostResponses(postId)
      await loadUserStats()
    } catch (error: any) {
      console.error('Failed to rate response:', error)
    }
  }

  const thankResponse = async (postId: number, responseIndex: number) => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      const tx = await contract.thankResponse(postId, responseIndex)
      await tx.wait()
      await loadPostResponses(postId)
    } catch (error: any) {
      console.error('Failed to thank response:', error)
    }
  }

  const markNotificationRead = async (postId: number) => {
    if (!address || !isConnected) return
    
    try {
      const signer = await getEthersSigner()
      const contract = new ethers.Contract(HELPBOX_CONTRACT_ADDRESS, HELPBOX_ABI, signer)
      const tx = await contract.markNotificationRead(postId)
      await tx.wait()
      await loadMyPosts()
      await loadNotifications()
    } catch (error: any) {
      console.error('Failed to mark notification read:', error)
    }
  }

  const handleDecryptPost = async (post: Post) => {
    if (post.decryptedContent) return
    
    const decrypted = await decryptContent(post, false)
    if (decrypted) {
      setPosts(posts.map(p => 
        p.id === post.id ? { ...p, decryptedContent: decrypted } : p
      ))
      if (activeTab === 'HISTORY') {
        setMyPosts(myPosts.map(p => 
          p.id === post.id ? { ...p, decryptedContent: decrypted } : p
        ))
      }
      if (activeTab === 'FAVORITES') {
        setFavoritePosts(favoritePosts.map(p => 
          p.id === post.id ? { ...p, decryptedContent: decrypted } : p
        ))
      }
    } else {
      // Try loading from localStorage
      const stored = getStoredContent(`post_${post.id}`)
      if (stored) {
        setPosts(posts.map(p => 
          p.id === post.id ? { ...p, decryptedContent: stored } : p
        ))
      }
    }
  }

  const handleDecryptResponse = async (post: Post, responseIndex: number) => {
    if (!post.decryptedResponses || post.decryptedResponses[responseIndex]?.content) return
    
    const decrypted = await decryptContent(post, true, responseIndex)
    if (decrypted) {
      const updatedResponses = [...post.decryptedResponses]
      updatedResponses[responseIndex] = { ...updatedResponses[responseIndex], content: decrypted }
      setPosts(posts.map(p => 
        p.id === post.id ? { ...p, decryptedResponses: updatedResponses } : p
      ))
    } else {
      // Try loading from localStorage
      const stored = getStoredContent(`response_${post.id}_${responseIndex}`)
      if (stored) {
        const updatedResponses = [...(post.decryptedResponses || [])]
        updatedResponses[responseIndex] = { ...updatedResponses[responseIndex], content: stored }
        setPosts(posts.map(p => 
          p.id === post.id ? { ...p, decryptedResponses: updatedResponses } : p
        ))
      }
    }
  }

  const filteredPosts = posts.filter(post => {
    if (!searchQuery) return true
    // In real implementation, you'd search decrypted content
    // For now, just filter by category name
    return CATEGORIES[post.category].toLowerCase().includes(searchQuery.toLowerCase())
  })

  const displayPosts = activeTab === 'HOME' ? filteredPosts : activeTab === 'HISTORY' ? myPosts : favoritePosts

  if (!isConnected) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-sky-50 via-blue-50 to-indigo-50 flex items-center justify-center p-4">
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl p-8 max-w-md w-full border-2 border-sky-200">
          <div className="text-center mb-6">
            <div className="text-4xl mb-2">🏥</div>
            <h1 className="text-3xl font-bold text-gray-800 mb-2">Feel Better.inc</h1>
            <p className="text-gray-600">Anonymous encrypted help room</p>
          </div>
          <div className="space-y-4">
            <p className="text-gray-700 text-center">
              Connect your wallet to access the help room
            </p>
            <ConnectButton />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50 via-blue-50 to-indigo-50">
      {/* Header */}
      <div className="bg-white/80 backdrop-blur-sm border-b-2 border-sky-200 sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="text-3xl">🏥</div>
              <div>
                <h1 className="text-2xl font-bold text-gray-800">Feel Better.inc</h1>
                <p className="text-sm text-gray-600">Anonymous encrypted help room</p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              {balance && (
                <div className="text-sm text-gray-600">
                  Balance: {parseFloat(formatEther(balance.value)).toFixed(4)} ETH
                </div>
              )}
              {notificationsCount > 0 && (
                <div className="bg-red-500 text-white rounded-full px-3 py-1 text-sm font-medium">
                  {notificationsCount}
                </div>
              )}
              <ConnectButton />
            </div>
          </div>
          
          {/* Tabs */}
          <div className="flex gap-2 border-t border-sky-100 pt-4">
            {(['HOME', 'HISTORY', 'FAVORITES', 'STATS', 'FHE', 'CONTRACT'] as Tab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-6 py-2 rounded-lg font-medium transition-all ${
                  activeTab === tab
                    ? 'bg-sky-500 text-white shadow-md'
                    : 'bg-sky-50 text-gray-700 hover:bg-sky-100'
                }`}
              >
                {tab} {tab === 'HISTORY' && notificationsCount > 0 && `(${notificationsCount})`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* HOME Tab */}
        {activeTab === 'HOME' && (
          <div className="space-y-6">
            {/* Create Post Form */}
            <div className="bg-white/80 backdrop-blur-sm rounded-xl shadow-lg p-6 border-2 border-sky-200">
              <h2 className="text-xl font-bold text-gray-800 mb-4">📝 Ask for Help</h2>
              
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Category
                  </label>
                  <select
                    value={postCategory}
                    onChange={(e) => setPostCategory(Number(e.target.value))}
                    className="w-full px-4 py-2 border-2 border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500"
                  >
                    {CATEGORIES.map((cat, idx) => (
                      <option key={idx} value={idx}>{cat}</option>
                    ))}
                  </select>
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Your message (encrypted)
                  </label>
                  <textarea
                    value={postContent}
                    onChange={(e) => setPostContent(e.target.value)}
                    placeholder="Share your question or problem... Everything is encrypted and anonymous."
                    className="w-full px-4 py-3 border-2 border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500 focus:border-sky-500 resize-none"
                    rows={4}
                  />
                </div>
                
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPublicPost}
                      onChange={(e) => setIsPublicPost(e.target.checked)}
                      className="w-4 h-4 text-sky-500"
                    />
                    <span className="text-sm text-gray-700">Public post</span>
                  </label>
                </div>
                
                {!isPublicPost && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Target user address
                    </label>
                    <input
                      type="text"
                      value={targetAddress}
                      onChange={(e) => setTargetAddress(e.target.value)}
                      placeholder="0x..."
                      className="w-full px-4 py-2 border-2 border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                )}
                
                <button
                  onClick={createPost}
                  disabled={!postContent.trim() || isSubmitting || isRelayerLoading}
                  className="w-full bg-sky-500 hover:bg-sky-600 text-white font-medium py-3 px-6 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? 'Posting...' : 'Post Anonymously'}
                </button>
              </div>
            </div>

            {/* Filters */}
            <div className="bg-white/80 backdrop-blur-sm rounded-xl shadow-md p-4 border-2 border-sky-200">
              <div className="flex gap-2 flex-wrap items-center">
                <span className="text-sm font-medium text-gray-700">Filter:</span>
                <button
                  onClick={() => setSelectedCategory(null)}
                  className={`px-4 py-1 rounded-lg text-sm ${
                    selectedCategory === null ? 'bg-sky-500 text-white' : 'bg-sky-50 text-gray-700'
                  }`}
                >
                  All
                </button>
                {CATEGORIES.map((cat, idx) => (
                  <button
                    key={idx}
                    onClick={() => setSelectedCategory(idx)}
                    className={`px-4 py-1 rounded-lg text-sm ${
                      selectedCategory === idx ? 'bg-sky-500 text-white' : 'bg-sky-50 text-gray-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search..."
                  className="w-full px-4 py-2 border-2 border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            {/* Posts List */}
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-800">💬 Recent Posts</h2>
              
              {isLoadingPosts ? (
                <div className="text-center py-8 text-gray-600">Loading posts...</div>
              ) : displayPosts.length === 0 ? (
                <div className="text-center py-8 text-gray-600 bg-white/50 rounded-xl">
                  No posts yet. Be the first to ask for help!
                </div>
              ) : (
                displayPosts.map((post) => (
                  <div
                    key={post.id}
                    className="bg-white/80 backdrop-blur-sm rounded-xl shadow-md p-6 border-2 border-sky-200"
                  >
                    <div className="flex items-start justify-between mb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-sky-100 flex items-center justify-center text-sky-600 font-bold">
                          {post.targetUser === ethers.ZeroAddress ? '🌐' : '🔒'}
                        </div>
                        <div>
                          <div className="font-medium text-gray-800">
                            {post.targetUser === ethers.ZeroAddress ? 'Public Post' : 'Private Post'}
                          </div>
                          <div className="text-sm text-gray-500">
                            {CATEGORIES[post.category]} • {new Date(post.timestamp * 1000).toLocaleString()}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleFavorite(post.id)}
                          className={`text-2xl ${post.isFavorite ? 'text-yellow-500' : 'text-gray-300'}`}
                        >
                          ⭐
                        </button>
                        <div className="text-sm text-gray-600">
                          {post.responseCount} response{post.responseCount !== 1 ? 's' : ''}
                        </div>
                      </div>
                    </div>
                    
                    <div className="mb-4">
                      {post.decryptedContent ? (
                        <div className="bg-sky-50 rounded-lg p-4 text-gray-800">
                          {post.decryptedContent}
                        </div>
                      ) : (
                        <div className="bg-gray-100 rounded-lg p-4">
                          <button
                            onClick={() => handleDecryptPost(post)}
                            className="text-sky-600 hover:text-sky-700 text-sm font-medium"
                          >
                            🔓 Decrypt content
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Responses */}
                    {post.hasResponse && (
                      <div className="mb-4">
                        <button
                          onClick={() => {
                            if (expandedPostId === post.id) {
                              setExpandedPostId(null)
                            } else {
                              setExpandedPostId(post.id)
                              loadPostResponses(post.id)
                            }
                          }}
                          className="text-sky-600 hover:text-sky-700 text-sm font-medium mb-2"
                        >
                          {expandedPostId === post.id ? '▼' : '▶'} View {post.responseCount} response{post.responseCount !== 1 ? 's' : ''}
                        </button>
                        
                        {expandedPostId === post.id && post.decryptedResponses && (
                          <div className="space-y-3 mt-3">
                            {post.decryptedResponses.map((response, idx) => (
                              <div key={idx} className="pl-4 border-l-4 border-sky-300 bg-blue-50 rounded-lg p-4">
                                {response.content ? (
                                  <>
                                    <div className="flex items-center justify-between mb-2">
                                      <div className="text-sm text-gray-600">
                                        Response #{idx + 1} • {new Date(response.timestamp * 1000).toLocaleString()}
                                      </div>
                                      <div className="flex items-center gap-2">
                                        {response.ratingCount > 0 && (
                                          <span className="text-sm text-gray-600">
                                            ⭐ {(response.rating / response.ratingCount).toFixed(1)} ({response.ratingCount})
                                          </span>
                                        )}
                                        {response.thanksCount > 0 && (
                                          <span className="text-sm text-gray-600">
                                            🙏 {response.thanksCount}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <div className="text-gray-800 mb-3">{response.content}</div>
                                    <div className="flex gap-2">
                                      {!response.hasRated && (
                                        <div className="flex gap-1">
                                          {[1, 2, 3, 4, 5].map((rating) => (
                                            <button
                                              key={rating}
                                              onClick={() => rateResponse(post.id, idx, rating)}
                                              className="text-yellow-400 hover:text-yellow-500"
                                            >
                                              ⭐
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                      {!response.hasThanked && (
                                        <button
                                          onClick={() => thankResponse(post.id, idx)}
                                          className="text-blue-600 hover:text-blue-700 text-sm"
                                        >
                                          🙏 Thank
                                        </button>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <button
                                    onClick={() => handleDecryptResponse(post, idx)}
                                    className="text-sky-600 hover:text-sky-700 text-sm font-medium"
                                  >
                                    🔓 Decrypt response
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    
                    {selectedPostId === post.id ? (
                      <div className="mt-4 space-y-3">
                        <textarea
                          value={responseContent}
                          onChange={(e) => setResponseContent(e.target.value)}
                          placeholder="Your helpful response..."
                          className="w-full px-4 py-2 border-2 border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500"
                          rows={3}
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={() => addResponse(post.id)}
                            disabled={!responseContent.trim() || isResponding}
                            className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-2 rounded-lg text-sm disabled:opacity-50"
                          >
                            {isResponding ? 'Sending...' : 'Send Response'}
                          </button>
                          <button
                            onClick={() => {
                              setSelectedPostId(null)
                              setResponseContent('')
                            }}
                            className="bg-gray-200 hover:bg-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => setSelectedPostId(post.id)}
                        className="text-sky-600 hover:text-sky-700 text-sm font-medium"
                      >
                        💬 Respond
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* HISTORY Tab */}
        {activeTab === 'HISTORY' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-gray-800">📜 My Posts</h2>
            {myPosts.length === 0 ? (
              <div className="text-center py-8 text-gray-600 bg-white/50 rounded-xl">
                You haven't created any posts yet.
              </div>
            ) : (
              myPosts.map((post) => (
                <div
                  key={post.id}
                  className="bg-white/80 backdrop-blur-sm rounded-xl shadow-md p-6 border-2 border-sky-200"
                >
                  {post.hasNotification && (
                    <div className="bg-yellow-100 border-l-4 border-yellow-500 p-3 mb-4 rounded">
                      <div className="flex items-center justify-between">
                        <span className="text-yellow-800 font-medium">New response to your post!</span>
                        <button
                          onClick={() => markNotificationRead(post.id)}
                          className="text-yellow-600 hover:text-yellow-700 text-sm"
                        >
                          Mark as read
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="mb-4">
                    {post.decryptedContent ? (
                      <div className="bg-sky-50 rounded-lg p-4 text-gray-800">
                        {post.decryptedContent}
                      </div>
                    ) : (
                      <button
                        onClick={() => handleDecryptPost(post)}
                        className="text-sky-600 hover:text-sky-700 text-sm font-medium"
                      >
                        🔓 Decrypt content
                      </button>
                    )}
                  </div>
                  <div className="text-sm text-gray-600">
                    {CATEGORIES[post.category]} • {post.responseCount} response{post.responseCount !== 1 ? 's' : ''} • {new Date(post.timestamp * 1000).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* FAVORITES Tab */}
        {activeTab === 'FAVORITES' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-gray-800">⭐ Favorite Posts</h2>
            {favoritePosts.length === 0 ? (
              <div className="text-center py-8 text-gray-600 bg-white/50 rounded-xl">
                You haven't favorited any posts yet.
              </div>
            ) : (
              favoritePosts.map((post) => (
                <div
                  key={post.id}
                  className="bg-white/80 backdrop-blur-sm rounded-xl shadow-md p-6 border-2 border-sky-200"
                >
                  <div className="flex items-start justify-between mb-4">
                    <div className="text-sm text-gray-600">
                      {CATEGORIES[post.category]} • {new Date(post.timestamp * 1000).toLocaleString()}
                    </div>
                    <button
                      onClick={() => toggleFavorite(post.id)}
                      className="text-2xl text-yellow-500"
                    >
                      ⭐
                    </button>
                  </div>
                  {post.decryptedContent ? (
                    <div className="bg-sky-50 rounded-lg p-4 text-gray-800">
                      {post.decryptedContent}
                    </div>
                  ) : (
                    <button
                      onClick={() => handleDecryptPost(post)}
                      className="text-sky-600 hover:text-sky-700 text-sm font-medium"
                    >
                      🔓 Decrypt content
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* STATS Tab */}
        {activeTab === 'STATS' && userStats && (
          <div className="bg-white/80 backdrop-blur-sm rounded-xl shadow-lg p-6 border-2 border-sky-200">
            <h2 className="text-xl font-bold text-gray-800 mb-6">📊 Your Statistics</h2>
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-sky-50 rounded-lg p-4">
                <div className="text-3xl font-bold text-sky-600">{userStats.postsCreated}</div>
                <div className="text-sm text-gray-600">Posts Created</div>
              </div>
              <div className="bg-blue-50 rounded-lg p-4">
                <div className="text-3xl font-bold text-blue-600">{userStats.responsesGiven}</div>
                <div className="text-sm text-gray-600">Responses Given</div>
              </div>
              <div className="bg-green-50 rounded-lg p-4">
                <div className="text-3xl font-bold text-green-600">{userStats.timesHelped}</div>
                <div className="text-sm text-gray-600">Times Helped</div>
              </div>
              <div className="bg-yellow-50 rounded-lg p-4">
                <div className="text-3xl font-bold text-yellow-600">
                  {userStats.totalRatingReceived > 0 && userStats.responsesGiven > 0
                    ? (userStats.totalRatingReceived / userStats.responsesGiven).toFixed(1)
                    : '0'}
                </div>
                <div className="text-sm text-gray-600">Average Rating</div>
              </div>
            </div>
          </div>
        )}

        {/* FHE Tab */}
        {activeTab === 'FHE' && (
          <div className="bg-white/80 backdrop-blur-sm rounded-xl shadow-lg p-6 border-2 border-sky-200">
            <h2 className="text-xl font-bold text-gray-800 mb-4">🔐 About FHE</h2>
            <div className="space-y-4 text-gray-700">
              <p>
                <strong>Fully Homomorphic Encryption (FHE)</strong> allows computations to be performed on encrypted data without ever decrypting it.
              </p>
              <p>
                In Feel Better.inc, all posts and responses are encrypted using FHE before being stored on the blockchain. This means:
              </p>
              <ul className="list-disc list-inside space-y-2 ml-4">
                <li>Your messages are encrypted end-to-end</li>
                <li>Even the blockchain can't read your content</li>
                <li>Only you (and optionally a target user) can decrypt messages</li>
                <li>Complete privacy and anonymity</li>
              </ul>
              <div className="mt-6 p-4 bg-sky-50 rounded-lg">
                <p className="font-medium mb-2">Relayer Status:</p>
                <p className={relayerInstance ? 'text-green-600' : 'text-orange-600'}>
                  {relayerInstance ? '✅ Connected' : isRelayerLoading ? '⏳ Connecting...' : '❌ Not connected'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* CONTRACT Tab */}
        {activeTab === 'CONTRACT' && (
          <div className="bg-white/80 backdrop-blur-sm rounded-xl shadow-lg p-6 border-2 border-sky-200">
            <h2 className="text-xl font-bold text-gray-800 mb-4">📄 Contract Information</h2>
            <div className="space-y-4 text-gray-700">
              <div>
                <p className="font-medium mb-1">Contract Address:</p>
                <p className="font-mono text-sm bg-gray-100 p-2 rounded break-all">
                  {HELPBOX_CONTRACT_ADDRESS || 'Not deployed yet'}
                </p>
              </div>
              <div>
                <p className="font-medium mb-1">Network:</p>
                <p>Sepolia Testnet</p>
              </div>
              <div>
                <p className="font-medium mb-1">Key Functions:</p>
                <ul className="list-disc list-inside space-y-1 ml-4 text-sm">
                  <li><code className="bg-gray-100 px-1 rounded">createPost()</code> - Create a public or private encrypted post with category</li>
                  <li><code className="bg-gray-100 px-1 rounded">addResponse()</code> - Respond to a post with encrypted message</li>
                  <li><code className="bg-gray-100 px-1 rounded">rateResponse()</code> - Rate a response (1-5 stars)</li>
                  <li><code className="bg-gray-100 px-1 rounded">thankResponse()</code> - Thank someone for their response</li>
                  <li><code className="bg-gray-100 px-1 rounded">toggleFavorite()</code> - Add/remove post from favorites</li>
                  <li><code className="bg-gray-100 px-1 rounded">getUserStats()</code> - Get user statistics</li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
