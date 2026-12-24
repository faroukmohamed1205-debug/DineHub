import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { apiOrigin } from '../api';
import { assetUrl } from './asset-url';
import { dishImage, illustration } from './dish-image';

export function DishPhoto({ item, en, radius }: {
  item: {name: string; imageUrl?: string | null}; en: boolean; radius: number;
}) {
  const photo = dishImage(item.name, item.imageUrl);
  const [failed, fail] = useState<string[]>([]);
  const [loaded, show] = useState('');
  const uri = [photo.uri, item.imageUrl].map(path => path && assetUrl(path, apiOrigin))
    .find(path => path && !failed.includes(path));
  const source = uri || illustration(item.name);
  if (failed.includes(source)) return <View accessibilityLabel={item.name} style={{alignItems:'center', padding:18}}><Text style={{fontSize:40}}>🍽️</Text></View>;
  return <View style={{borderRadius: radius, overflow:'hidden'}}>
    <Image key={source} accessibilityLabel={item.name} source={{uri:source}} resizeMode="cover"
      style={{width:'100%', aspectRatio: 1.85}} onLoad={() => show(source)}
      onError={() => fail(old => [...old, source])} />
    {(!uri || (photo.sample && loaded === uri && photo.uri === uri)) &&
      <Text style={{position:'absolute', bottom:10, end:10, color:'white', backgroundColor:'rgba(0,0,0,0.74)',
        paddingHorizontal:10, paddingVertical:4, borderRadius:12, fontSize:12}}>
        {en ? 'Illustrative photo' : 'صورة توضيحية'}
      </Text>}
  </View>;
}
