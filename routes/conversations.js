const express = require('express');
const router = express.Router();
const Message = require('../models/Message');

// Get all conversations (grouped by wa_id) with enhanced aggregation
router.get('/', async (req, res) => {
  try {
    console.log('📋 Fetching conversations...');
    
    const conversations = await Message.aggregate([
      {
        $group: {
          _id: '$wa_id',
          profile_name: { $first: '$profile_name' },
          last_message: { $last: '$message_body' },
          last_timestamp: { $last: '$timestamp' },
          message_count: { $sum: 1 },
          unread_count: { 
            $sum: { 
              $cond: [
                { 
                  $and: [
                    { $ne: ['$status', 'read'] },
                    { $eq: ['$is_outgoing', false] }
                  ]
                }, 
                1, 
                0 
              ] 
            } 
          },
          last_message_type: { $last: '$type' },
          has_outgoing: { $max: '$is_outgoing' }
        }
      },
      {
        $addFields: {
          // Convert timestamp to number for proper sorting
          last_timestamp_num: { $toDouble: '$last_timestamp' }
        }
      },
      {
        $sort: { last_timestamp_num: -1 }
      },
      {
        $project: {
          _id: 1,
          profile_name: 1,
          last_message: 1,
          last_timestamp: 1,
          message_count: 1,
          unread_count: 1,
          last_message_type: 1,
          has_outgoing: 1
        }
      }
    ]);
    
    console.log(`✅ Found ${conversations.length} conversations`);
    
    // Add some metadata for debugging
    const response = {
      conversations,
      metadata: {
        total_conversations: conversations.length,
        timestamp: new Date().toISOString(),
        total_unread: conversations.reduce((sum, conv) => sum + conv.unread_count, 0)
      }
    };
    
    // For the frontend, we just send the conversations array
    res.json(conversations);
    
  } catch (error) {
    console.error('❌ Error fetching conversations:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: 'Failed to fetch conversations',
      timestamp: new Date().toISOString()
    });
  }
});

// Get messages for a specific conversation with pagination and filtering
router.get('/:wa_id/messages', async (req, res) => {
  try {
    const { wa_id } = req.params;
    const { 
      limit = 100, 
      skip = 0, 
      before_timestamp,
      after_timestamp,
      message_type = 'all'
    } = req.query;

    console.log(`💬 Fetching messages for wa_id: ${wa_id}`);
    console.log(`📊 Query params - limit: ${limit}, skip: ${skip}, type: ${message_type}`);

    // Build query
    let query = { wa_id };
    
    // Add timestamp filters
    if (before_timestamp || after_timestamp) {
      query.timestamp = {};
      if (before_timestamp) query.timestamp.$lt = before_timestamp;
      if (after_timestamp) query.timestamp.$gt = after_timestamp;
    }
    
    // Add message type filter
    if (message_type !== 'all') {
      query.type = message_type;
    }

    // Execute query with pagination
    const messages = await Message.find(query)
      .sort({ timestamp: 1 })
      .limit(parseInt(limit))
      .skip(parseInt(skip));

    console.log(`✅ Found ${messages.length} messages for conversation ${wa_id}`);

    // Get conversation info
    const conversationInfo = await Message.findOne({ wa_id }, 'profile_name').lean();

    // Mark messages as read (simulate WhatsApp behavior)
    await Message.updateMany(
      { wa_id, is_outgoing: false, status: { $ne: 'read' } },
      { status: 'read', updated_at: new Date() }
    );

    const response = {
      messages,
      metadata: {
        conversation_id: wa_id,
        profile_name: conversationInfo?.profile_name || 'Unknown Contact',
        message_count: messages.length,
        has_more: messages.length === parseInt(limit),
        timestamp: new Date().toISOString()
      }
    };

    // For the frontend, we just send the messages array
    res.json(messages);

  } catch (error) {
    console.error('❌ Error fetching messages:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: `Failed to fetch messages for conversation ${req.params.wa_id}`,
      timestamp: new Date().toISOString()
    });
  }
});

// Send a new message (enhanced with validation and better error handling)
router.post('/:wa_id/messages', async (req, res) => {
  try {
    const { wa_id } = req.params;
    const { message_body, profile_name, message_type = 'text' } = req.body;
    
    console.log(`📤 Sending message to wa_id: ${wa_id}`);
    console.log(`📝 Message content: "${message_body}"`);

    // Validation
    if (!message_body || message_body.trim().length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'message_body is required and cannot be empty',
        timestamp: new Date().toISOString()
      });
    }

    if (message_body.length > 1000) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'message_body cannot exceed 1000 characters',
        timestamp: new Date().toISOString()
      });
    }

    // Find the conversation to get profile name
    const existingMessage = await Message.findOne({ wa_id });
    const finalProfileName = profile_name || (existingMessage ? existingMessage.profile_name : 'Unknown User');
    
    // Generate unique message ID
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const metaMsgId = `meta_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    
    const newMessage = new Message({
      id: messageId,
      meta_msg_id: metaMsgId,
      from: '918329446654', // Business number (this could be configurable)
      to: wa_id,
      wa_id: wa_id,
      profile_name: finalProfileName,
      message_body: message_body.trim(),
      timestamp: Math.floor(Date.now() / 1000).toString(),
      type: message_type,
      status: 'sent',
      is_outgoing: true,
      created_at: new Date(),
      updated_at: new Date()
    });
    
    await newMessage.save();
    console.log(`✅ Message saved with ID: ${messageId}`);
    
    // Emit to all connected clients (io is passed from main app)
    const io = req.app.get('io');
    if (io) {
      io.emit('new_message', newMessage);
      console.log(`📡 Broadcasted new message to all clients`);
    }
    
    // Simulate message delivery status updates (like real WhatsApp)
    setTimeout(async () => {
      try {
        await Message.updateOne(
          { id: messageId },
          { status: 'delivered', updated_at: new Date() }
        );
        
        if (io) {
          io.emit('message_status_update', { 
            id: messageId, 
            meta_msg_id: metaMsgId,
            status: 'delivered' 
          });
        }
        console.log(`📊 Updated message ${messageId} status to delivered`);
      } catch (error) {
        console.error('Error updating message status:', error);
      }
    }, 1000 + Math.random() * 2000); // Random delay 1-3 seconds
    
    // Simulate read status (optional - like if recipient reads immediately)
    if (Math.random() < 0.3) { // 30% chance of immediate read
      setTimeout(async () => {
        try {
          await Message.updateOne(
            { id: messageId },
            { status: 'read', updated_at: new Date() }
          );
          
          if (io) {
            io.emit('message_status_update', { 
              id: messageId, 
              meta_msg_id: metaMsgId,
              status: 'read' 
            });
          }
          console.log(`📊 Updated message ${messageId} status to read`);
        } catch (error) {
          console.error('Error updating message status to read:', error);
        }
      }, 3000 + Math.random() * 5000); // Random delay 3-8 seconds
    }
    
    res.status(201).json(newMessage);
    
  } catch (error) {
    console.error('❌ Error sending message:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: `Failed to send message to conversation ${req.params.wa_id}`,
      timestamp: new Date().toISOString()
    });
  }
});

// Get conversation statistics
router.get('/:wa_id/stats', async (req, res) => {
  try {
    const { wa_id } = req.params;
    
    const stats = await Message.aggregate([
      { $match: { wa_id } },
      {
        $group: {
          _id: null,
          total_messages: { $sum: 1 },
          incoming_messages: { $sum: { $cond: ['$is_outgoing', 0, 1] } },
          outgoing_messages: { $sum: { $cond: ['$is_outgoing', 1, 0] } },
          unread_messages: { 
            $sum: { 
              $cond: [
                { $and: [{ $ne: ['$status', 'read'] }, { $eq: ['$is_outgoing', false] }] }, 
                1, 
                0 
              ] 
            } 
          },
          first_message: { $min: '$timestamp' },
          last_message: { $max: '$timestamp' },
          message_types: { $addToSet: '$type' }
        }
      }
    ]);

    const conversationStats = stats[0] || {
      total_messages: 0,
      incoming_messages: 0,
      outgoing_messages: 0,
      unread_messages: 0,
      first_message: null,
      last_message: null,
      message_types: []
    };

    res.json({
      wa_id,
      ...conversationStats,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error fetching conversation stats:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: `Failed to fetch stats for conversation ${req.params.wa_id}`,
      timestamp: new Date().toISOString()
    });
  }
});

// Delete conversation (soft delete - mark as deleted)
router.delete('/:wa_id', async (req, res) => {
  try {
    const { wa_id } = req.params;
    
    // Instead of hard delete, mark as deleted
    const result = await Message.updateMany(
      { wa_id },
      { 
        deleted_at: new Date(),
        status: 'deleted',
        updated_at: new Date()
      }
    );

    console.log(`🗑️ Soft deleted ${result.modifiedCount} messages for conversation ${wa_id}`);

    res.json({
      message: 'Conversation deleted successfully',
      deleted_messages: result.modifiedCount,
      wa_id,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error deleting conversation:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: `Failed to delete conversation ${req.params.wa_id}`,
      timestamp: new Date().toISOString()
    });
  }
});

// Search messages in a conversation
router.get('/:wa_id/search', async (req, res) => {
  try {
    const { wa_id } = req.params;
    const { q, limit = 50 } = req.query;

    if (!q || q.trim().length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Query parameter "q" is required',
        timestamp: new Date().toISOString()
      });
    }

    const messages = await Message.find({
      wa_id,
      message_body: new RegExp(q.trim(), 'i'),
      deleted_at: { $exists: false }
    })
    .sort({ timestamp: -1 })
    .limit(parseInt(limit));

    res.json({
      search_query: q,
      results: messages,
      result_count: messages.length,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ Error searching messages:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: `Failed to search messages in conversation ${req.params.wa_id}`,
      timestamp: new Date().toISOString()
    });
  }
});

module.exports = router;