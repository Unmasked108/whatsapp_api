const fs = require('fs');
const path = require('path');
const connectDB = require('../db');
const Message = require('../models/Message');

async function processSampleData() {
  try {
    console.log('Starting sample data processing...');
    
    // Connect to database
    await connectDB();
    console.log('Connected to database');
    
    // Clear existing data
    await Message.deleteMany({});
    console.log('Cleared existing messages');

    const sampleDataDir = path.join(__dirname, '../sample_data');
    console.log(`Sample data directory: ${sampleDataDir}`);
    
    // Check if directory exists
    if (!fs.existsSync(sampleDataDir)) {
      console.error(`Sample data directory does not exist: ${sampleDataDir}`);
      process.exit(1);
    }
    
    // Read all files in the sample_data directory
    const allFiles = fs.readdirSync(sampleDataDir);
    console.log(`Files found in sample_data directory: ${allFiles.join(', ')}`);
    
    // Filter for JSON files
    const jsonFiles = allFiles.filter(file => file.endsWith('.json'));
    console.log(`JSON files to process: ${jsonFiles.join(', ')}`);
    
    if (jsonFiles.length === 0) {
      console.log('No JSON files found in sample_data directory');
      process.exit(0);
    }
    
    for (const fileName of jsonFiles) {
      const filePath = path.join(sampleDataDir, fileName);
      
      try {
        console.log(`\n--- Processing ${fileName} ---`);
        
        const fileContent = fs.readFileSync(filePath, 'utf8');
        console.log(`File content length: ${fileContent.length} characters`);
        
        const payload = JSON.parse(fileContent);
        console.log(`Payload type: ${payload.payload_type}`);
        console.log(`Payload keys: ${Object.keys(payload).join(', ')}`);
        
        if (payload.payload_type === 'whatsapp_webhook') {
          console.log('Processing WhatsApp webhook payload...');
          
          // Check if metaData exists
          if (!payload.metaData || !payload.metaData.entry || !payload.metaData.entry[0]) {
            console.log('Invalid payload structure - missing metaData.entry');
            continue;
          }
          
          const entry = payload.metaData.entry[0];
          console.log(`Entry ID: ${entry.id}`);
          
          if (!entry.changes || !entry.changes[0]) {
            console.log('Invalid payload structure - missing entry.changes');
            continue;
          }
          
          const changes = entry.changes[0];
          console.log(`Changes field: ${changes.field}`);
          
          if (changes.field === 'messages') {
            const value = changes.value;
            console.log(`Value keys: ${Object.keys(value).join(', ')}`);
            
            // Process incoming messages
            if (value.messages && value.messages.length > 0) {
              console.log(`Processing ${value.messages.length} messages`);
              
              for (const message of value.messages) {
                const contact = value.contacts ? value.contacts.find(c => c.wa_id === message.from) : null;
                
                // Determine if message is outgoing (from business number)
                const isOutgoing = message.from === value.metadata?.display_phone_number;
                console.log(`Message ${message.id} - From: ${message.from}, Is outgoing: ${isOutgoing}`);
                
                const messageData = {
                  id: message.id,
                  meta_msg_id: message.id,
                  from: message.from,
                  to: isOutgoing ? (contact ? contact.wa_id : 'unknown') : value.metadata?.display_phone_number,
                  wa_id: isOutgoing ? (contact ? contact.wa_id : 'unknown') : message.from,
                  profile_name: contact ? contact.profile?.name : (isOutgoing ? 'Business' : 'Unknown'),
                  message_body: message.text ? message.text.body : (message.interactive ? 'Interactive message' : ''),
                  timestamp: message.timestamp,
                  type: message.type || 'text',
                  status: 'sent',
                  is_outgoing: isOutgoing,
                  created_at: new Date(payload.createdAt || Date.now()),
                  updated_at: new Date(payload.createdAt || Date.now())
                };
                
                console.log(`Message data:`, JSON.stringify(messageData, null, 2));
                
                // Check if message already exists
                const existingMessage = await Message.findOne({ id: message.id });
                if (!existingMessage) {
                  const newMessage = new Message(messageData);
                  await newMessage.save();
                  console.log(`✅ Saved message: ${message.id}`);
                } else {
                  console.log(`⚠️ Message already exists: ${message.id}`);
                }
              }
            }
            
            // Process status updates
            if (value.statuses && value.statuses.length > 0) {
              console.log(`Processing ${value.statuses.length} status updates`);
              
              for (const status of value.statuses) {
                console.log(`Status update - ID: ${status.id}, Status: ${status.status}`);
                
                const result = await Message.updateMany(
                  { 
                    $or: [
                      { id: status.id },
                      { meta_msg_id: status.id }
                    ]
                  },
                  { 
                    status: status.status,
                    updated_at: new Date(payload.createdAt || Date.now())
                  }
                );
                
                console.log(`✅ Updated ${result.modifiedCount} messages with status: ${status.status}`);
              }
            }
          } else {
            console.log(`Skipping - field is not 'messages': ${changes.field}`);
          }
        } else {
          console.log(`Skipping - payload_type is not 'whatsapp_webhook': ${payload.payload_type}`);
        }
        
      } catch (fileError) {
        console.error(`Error processing file ${fileName}:`, fileError.message);
        console.error('File error stack:', fileError.stack);
      }
    }

    console.log('\n=== Sample data processing completed! ===');
    
    // Display summary
    const messageCount = await Message.countDocuments();
    const conversations = await Message.distinct('wa_id');
    const outgoingCount = await Message.countDocuments({ is_outgoing: true });
    const incomingCount = await Message.countDocuments({ is_outgoing: false });
    
    console.log(`\n📊 Summary:`);
    console.log(`Total messages: ${messageCount}`);
    console.log(`Incoming messages: ${incomingCount}`);
    console.log(`Outgoing messages: ${outgoingCount}`);
    console.log(`Conversations: ${conversations.length}`);
    console.log(`Conversation IDs: ${conversations.join(', ')}`);
    
    // Show sample messages for verification
    if (messageCount > 0) {
      const sampleMessages = await Message.find({}).limit(3);
      console.log(`\n📝 Sample messages:`);
      sampleMessages.forEach((msg, index) => {
        console.log(`${index + 1}. ${msg.profile_name}: ${msg.message_body} (${msg.is_outgoing ? 'outgoing' : 'incoming'})`);
      });
    }
    
    process.exit(0);
    
  } catch (error) {
    console.error('❌ Error processing sample data:', error.message);
    console.error('Error stack:', error.stack);
    process.exit(1);
  }
}

// Add process event listeners for better error handling
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

processSampleData();