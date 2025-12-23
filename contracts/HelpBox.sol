// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title HelpBox
 * @notice Smart contract for anonymous encrypted help room
 * @dev Stores encrypted posts and responses using FHE. Content is encrypted off-chain
 *      and only encrypted bytes32 values are stored on-chain.
 */
contract HelpBox {
    // Available post categories
    enum Category { General, Health, Relationships, Work, Finance, Education, Other }
    
    // Post structure
    struct Post {
        address author;                    // Address of post creator
        address targetUser;                // address(0) for public posts, specific address for private
        bytes32 encryptedContent;          // Encrypted post content (encrypted off-chain via FHE)
        bytes32 encryptedResponse;         // First response (for quick access)
        uint256 timestamp;                 // When post was created
        bool hasResponse;                  // Whether post has any responses
        uint256 responseCount;             // Total number of responses
        Category category;                 // Post category
    }
    
    // Response structure
    struct Response {
        address responder;                 // Address of person who responded
        bytes32 encryptedContent;          // Encrypted response content
        uint256 timestamp;                 // When response was created
        uint256 totalRating;               // Sum of all ratings (1-5)
        uint256 ratingCount;               // Number of people who rated
    }
    
    // User statistics
    struct UserStats {
        uint256 postsCreated;              // Total posts created by user
        uint256 responsesGiven;            // Total responses given by user
        uint256 totalRatingReceived;       // Sum of all ratings received
        uint256 timesHelped;               // Number of times rated 4-5 stars (helpful)
    }
    
    mapping(uint256 => Post) public posts;
    mapping(uint256 => Response[]) public postResponses; // postId => responses
    mapping(address => uint256[]) public userPosts; // user => postIds
    mapping(address => uint256[]) public userResponses; // user => postIds where they responded
    mapping(address => mapping(uint256 => bool)) public favorites; // user => postId => isFavorite
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public responseRatings; // postId => responseIndex => user => hasRated
    mapping(uint256 => mapping(uint256 => address[])) public thanksForResponse; // postId => responseIndex => thankers
    mapping(address => UserStats) public userStats;
    mapping(address => uint256[]) public favoritePosts; // user => postIds (favorites)
    mapping(address => mapping(uint256 => bool)) public notifications; // user => postId => hasNewResponse
    
    uint256 public postCounter;
    
    event PostCreated(
        uint256 indexed postId,
        address indexed author,
        address indexed targetUser,
        bytes32 encryptedContent,
        Category category
    );
    
    event ResponseAdded(
        uint256 indexed postId,
        address indexed responder,
        bytes32 encryptedContent
    );
    
    event PostFavorited(uint256 indexed postId, address indexed user, bool isFavorite);
    event ResponseRated(uint256 indexed postId, uint256 indexed responseIndex, address indexed rater, uint8 rating);
    event ThanksGiven(uint256 indexed postId, uint256 indexed responseIndex, address indexed thanker);
    
    /**
     * @notice Create a new encrypted post
     * @param _targetUser Address of target user (address(0) for public posts)
     * @param _encryptedContent Encrypted content (bytes32)
     * @param _category Post category
     * @param attestation FHE attestation (currently not validated)
     * @return Post ID
     */
    function createPost(
        address _targetUser,
        bytes32 _encryptedContent,
        Category _category,
        bytes calldata /* attestation */
    ) external returns (uint256) {
        require(_encryptedContent != bytes32(0), "Content cannot be empty");
        
        uint256 postId = postCounter;
        postCounter++;
        
        posts[postId] = Post({
            author: msg.sender,
            targetUser: _targetUser,
            encryptedContent: _encryptedContent,
            encryptedResponse: bytes32(0),
            timestamp: block.timestamp,
            hasResponse: false,
            responseCount: 0,
            category: _category
        });
        
        userPosts[msg.sender].push(postId);
        userStats[msg.sender].postsCreated++;
        
        emit PostCreated(postId, msg.sender, _targetUser, _encryptedContent, _category);
        return postId;
    }
    
    // Add response to a post
    function addResponse(
        uint256 _postId,
        bytes32 _encryptedContent,
        bytes calldata /* attestation */
    ) external {
        Post storage post = posts[_postId];
        require(post.author != address(0), "Post does not exist");
        
        // Check if this is a private post and user is authorized
        if (post.targetUser != address(0)) {
            require(
                msg.sender == post.targetUser || msg.sender == post.author,
                "Not authorized to respond"
            );
        }
        
        postResponses[_postId].push(Response({
            responder: msg.sender,
            encryptedContent: _encryptedContent,
            timestamp: block.timestamp,
            totalRating: 0,
            ratingCount: 0
        }));
        
        // Update first response for quick access
        if (!post.hasResponse) {
            post.encryptedResponse = _encryptedContent;
            post.hasResponse = true;
        }
        
        post.responseCount++;
        userResponses[msg.sender].push(_postId);
        userStats[msg.sender].responsesGiven++;
        
        // Notify post author of new response
        if (msg.sender != post.author) {
            notifications[post.author][_postId] = true;
        }
        
        emit ResponseAdded(_postId, msg.sender, _encryptedContent);
    }
    
    // Rate a response (1-5)
    function rateResponse(
        uint256 _postId,
        uint256 _responseIndex,
        uint8 _rating
    ) external {
        require(_rating >= 1 && _rating <= 5, "Rating must be 1-5");
        require(postResponses[_postId].length > _responseIndex, "Response does not exist");
        
        Response storage response = postResponses[_postId][_responseIndex];
        require(response.responder != msg.sender, "Cannot rate your own response");
        require(!responseRatings[_postId][_responseIndex][msg.sender], "Already rated");
        
        responseRatings[_postId][_responseIndex][msg.sender] = true;
        response.totalRating += _rating;
        response.ratingCount++;
        
        // Update responder's stats if rating is helpful (4-5)
        if (_rating >= 4) {
            userStats[response.responder].timesHelped++;
            userStats[response.responder].totalRatingReceived += _rating;
        }
        
        emit ResponseRated(_postId, _responseIndex, msg.sender, _rating);
    }
    
    // Thank someone for a response
    function thankResponse(uint256 _postId, uint256 _responseIndex) external {
        require(postResponses[_postId].length > _responseIndex, "Response does not exist");
        
        Response storage response = postResponses[_postId][_responseIndex];
        require(response.responder != msg.sender, "Cannot thank your own response");
        
        address[] storage thankers = thanksForResponse[_postId][_responseIndex];
        for (uint256 i = 0; i < thankers.length; i++) {
            require(thankers[i] != msg.sender, "Already thanked");
        }
        
        thankers.push(msg.sender);
        
        emit ThanksGiven(_postId, _responseIndex, msg.sender);
    }
    
    // Add/remove from favorites
    function toggleFavorite(uint256 _postId) external {
        require(posts[_postId].author != address(0), "Post does not exist");
        
        bool isFavorite = favorites[msg.sender][_postId];
        favorites[msg.sender][_postId] = !isFavorite;
        
        if (!isFavorite) {
            favoritePosts[msg.sender].push(_postId);
        } else {
            // Remove from favorites array
            uint256[] storage favs = favoritePosts[msg.sender];
            for (uint256 i = 0; i < favs.length; i++) {
                if (favs[i] == _postId) {
                    favs[i] = favs[favs.length - 1];
                    favs.pop();
                    break;
                }
            }
        }
        
        emit PostFavorited(_postId, msg.sender, !isFavorite);
    }
    
    // Mark notification as read
    function markNotificationRead(uint256 _postId) external {
        notifications[msg.sender][_postId] = false;
    }
    
    function getPost(uint256 _postId) external view returns (
        address author,
        address targetUser,
        bytes32 encryptedContent,
        bytes32 encryptedResponse,
        uint256 timestamp,
        bool hasResponse,
        uint256 responseCount,
        Category category
    ) {
        Post storage post = posts[_postId];
        return (
            post.author,
            post.targetUser,
            post.encryptedContent,
            post.encryptedResponse,
            post.timestamp,
            post.hasResponse,
            post.responseCount,
            post.category
        );
    }
    
    function getPostResponse(uint256 _postId, uint256 _responseIndex) external view returns (
        address responder,
        bytes32 encryptedContent,
        uint256 timestamp,
        uint256 totalRating,
        uint256 ratingCount
    ) {
        Response storage response = postResponses[_postId][_responseIndex];
        return (
            response.responder,
            response.encryptedContent,
            response.timestamp,
            response.totalRating,
            response.ratingCount
        );
    }
    
    function getUserPosts(address _user) external view returns (uint256[] memory) {
        return userPosts[_user];
    }
    
    function getFavoritePosts(address _user) external view returns (uint256[] memory) {
        return favoritePosts[_user];
    }
    
    function getPostResponsesCount(uint256 _postId) external view returns (uint256) {
        return postResponses[_postId].length;
    }
    
    function getRecentPosts(uint256 _limit) external view returns (uint256[] memory) {
        uint256 count = _limit > postCounter ? postCounter : _limit;
        uint256[] memory recentPostIds = new uint256[](count);
        
        for (uint256 i = 0; i < count; i++) {
            recentPostIds[i] = postCounter - 1 - i;
        }
        
        return recentPostIds;
    }
    
    function getRecentPostsByCategory(Category _category, uint256 _limit) external view returns (uint256[] memory) {
        uint256[] memory result = new uint256[](_limit);
        uint256 resultIndex = 0;
        
        for (uint256 i = postCounter; i > 0 && resultIndex < _limit; i--) {
            uint256 postId = i - 1;
            if (posts[postId].category == _category) {
                result[resultIndex] = postId;
                resultIndex++;
            }
        }
        
        // Resize array
        uint256[] memory trimmed = new uint256[](resultIndex);
        for (uint256 i = 0; i < resultIndex; i++) {
            trimmed[i] = result[i];
        }
        
        return trimmed;
    }
    
    function getUserStats(address _user) external view returns (
        uint256 postsCreated,
        uint256 responsesGiven,
        uint256 totalRatingReceived,
        uint256 timesHelped
    ) {
        UserStats storage stats = userStats[_user];
        return (
            stats.postsCreated,
            stats.responsesGiven,
            stats.totalRatingReceived,
            stats.timesHelped
        );
    }
    
    function getThanksCount(uint256 _postId, uint256 _responseIndex) external view returns (uint256) {
        return thanksForResponse[_postId][_responseIndex].length;
    }
    
    function hasRatedResponse(uint256 _postId, uint256 _responseIndex, address _user) external view returns (bool) {
        return responseRatings[_postId][_responseIndex][_user];
    }
    
    function hasThankedResponse(uint256 _postId, uint256 _responseIndex, address _user) external view returns (bool) {
        address[] storage thankers = thanksForResponse[_postId][_responseIndex];
        for (uint256 i = 0; i < thankers.length; i++) {
            if (thankers[i] == _user) return true;
        }
        return false;
    }
    
    function getNotificationsCount(address _user) external view returns (uint256) {
        uint256[] memory userPostsList = userPosts[_user];
        uint256 count = 0;
        for (uint256 i = 0; i < userPostsList.length; i++) {
            if (notifications[_user][userPostsList[i]]) {
                count++;
            }
        }
        return count;
    }
}
