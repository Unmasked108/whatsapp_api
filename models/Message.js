const mongoose = require('mongoose');

// Message Schema
const messageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  meta_msg_id: String,
  from: String,
  to: String,
  wa_id: String,
  profile_name: String,
  message_body: String,
  timestamp: String,
  type: { type: String, default: 'text' },
  status: { type: String, default: 'sent' },
  conversation_id: String,
  is_outgoing: { type: Boolean, default: false },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now }
});

const Message = mongoose.model('processed_messages', messageSchema);

module.exports = Message;