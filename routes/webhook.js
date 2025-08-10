const express = require('express');
const router = express.Router();
const Message = require('../models/Message');

// Webhook endpoint for processing payloads
router.post('/', async (req, res) => {
  try {
    const payload = req.body;
    const io = req.app.get('io');
    
    if (payload.payload_type === 'whatsapp_webhook') {
      const entry = payload.metaData.entry[0];
      const changes = entry.changes[0];
      
      if (changes.field === 'messages') {
        const value = changes.value;
        
        // Process incoming messages
        if (value.messages && value.messages.length > 0) {
          const message = value.messages[0];
          const contact = value.contacts ? value.contacts[0] : null;
          
          const messageData = {
            id: message.id,
            meta_msg_id: message.id,
            from: message.from,
            to: value.metadata.display_phone_number,
            wa_id: message.from,
            profile_name: contact ? contact.profile.name : 'Unknown User',
            message_body: message.text ? message.text.body : '',
            timestamp: message.timestamp,
            type: message.type || 'text',
            status: 'received',
            is_outgoing: false,
            created_at: new Date(),
            updated_at: new Date()
          };
          
          // Check if message already exists
          const existingMessage = await Message.findOne({ id: message.id });
          if (!existingMessage) {
            const newMessage = new Message(messageData);
            await newMessage.save();
            io.emit('new_message', newMessage);
          }
        }
        
        // Process status updates
        if (value.statuses && value.statuses.length > 0) {
          const status = value.statuses[0];
          
          await Message.updateMany(
            { 
              $or: [
                { id: status.id },
                { meta_msg_id: status.meta_msg_id }
              ]
            },
            { 
              status: status.status,
              updated_at: new Date()
            }
          );
          
          io.emit('message_status_update', {
            id: status.id,
            meta_msg_id: status.meta_msg_id,
            status: status.status
          });
        }
      }
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;