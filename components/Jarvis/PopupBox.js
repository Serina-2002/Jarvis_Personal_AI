// components/Jarvis/PopupBox.js
import React from 'react';
import { View, Text } from 'react-native';

export default function PopupBox({ message }) {
  return (
    <View style={{
      margin: 10,
      padding: 15,
      borderWidth: 2,
      borderColor: '#00ffff',
      borderRadius: 10,
      backgroundColor: 'rgba(0, 0, 50, 0.6)',
      shadowColor: '#00ffff',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 1,
      shadowRadius: 10,
    }}>
      <Text style={{
        color: '#00ffff',
        fontSize: 16,
        fontFamily: 'monospace',
        textShadowColor: '#00ffff',
        textShadowOffset: { width: 1, height: 1 },
        textShadowRadius: 5
      }}>
        {message}
      </Text>
    </View>
  );
}
